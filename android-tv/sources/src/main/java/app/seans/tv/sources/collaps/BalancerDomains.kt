package app.seans.tv.sources.collaps

import app.seans.tv.sources.internal.Fetcher
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Where the Venom balancer behind Collaps lives today. It keeps moving to new domains; a
 * domain it has left answers every embed with HTTP 422. Its own script `actualize.js`
 * (read as text, never run) names the current one, as in the extension's `BalancerDomains`.
 *
 * `actualize.js` can itself point to a domain that already answers 422 (e.g. `corevia.ws` while
 * `nextembed.ws` from its list still plays). So a domain that answered 422 is remembered as
 * failed for [FAILED_TTL_MS] (12 h), never taken back from `actualize.js`, and [recover] probes
 * up to [PROBE_LIMIT] other `.ws` balancer domains in parallel to find the one answering now.
 */
internal class BalancerDomains(
    private val fetcher: Fetcher,
    private val file: File? = null,
    private val defaultHost: String = DEFAULT_HOST,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val mutex = Mutex()
    private var actualHost: String = defaultHost
    private val retired = LinkedHashSet<String>(BUILTIN_RETIRED)
    private val failed = HashMap<String, Long>()
    private var loaded = file == null
    private var lastForcedAt = Long.MIN_VALUE / 2
    private var lastRecoveryAt = Long.MIN_VALUE / 2

    /** The domain to ask now. */
    suspend fun host(): String = mutex.withLock {
        ensureLoaded()
        actualHost
    }

    /**
     * Reads actualize.js again, at most once a minute; call it only after a 422.
     * @return whether the balancer turned out to have moved.
     */
    suspend fun refresh(): Boolean = mutex.withLock {
        ensureLoaded()
        refreshLocked()
    }

    /**
     * [failedHost] answered 422 on [embedPath]. Marks its domain failed, re-reads `actualize.js`,
     * and if that still points to a failed domain, probes up to [PROBE_LIMIT] known `.ws` domains
     * in parallel for a real VenomPlayer page matching its own host.
     *
     * @return whether a working domain is now current.
     */
    suspend fun recover(failedHost: String, embedPath: String): Boolean {
        val candidates: List<String>
        val alreadyHealthy: Boolean
        mutex.withLock {
            ensureLoaded()
            domainOf(failedHost)?.let { failed[it] = clock() }
            if (!isFailedLocked(domainOf(actualHost))) {
                return true
            }
            val now = clock()
            if (now - lastRecoveryAt < FORCED_REFRESH_GAP_MS) {
                return false
            }
            lastRecoveryAt = now
            refreshLocked()
            if (!isFailedLocked(domainOf(actualHost))) {
                return true
            }
            candidates = retired.toList()
                .asReversed()
                .filter { it.endsWith(".$BALANCER_ZONE") && !isFailedLocked(it) }
                .distinct()
                .take(PROBE_LIMIT)
                .map { "api.$it" }
            alreadyHealthy = false
        }
        if (alreadyHealthy || candidates.isEmpty()) return false

        val normalizedPath = if (embedPath.startsWith("/")) embedPath else "/$embedPath"
        val answers = coroutineScope {
            candidates.map { candidateHost ->
                async {
                    val result = runCatching { fetcher.get("https://$candidateHost$normalizedPath", PROBE_HEADERS) }.getOrNull()
                    if (result != null && result.code == 200 && answersAsBalancer(result.body, candidateHost)) {
                        candidateHost to true
                    } else {
                        if (result?.code == 422) {
                            mutex.withLock { domainOf(candidateHost)?.let { failed[it] = clock() } }
                        }
                        candidateHost to false
                    }
                }
            }.awaitAll()
        }
        val working = answers.firstOrNull { it.second }?.first ?: return false
        mutex.withLock {
            domainOf(working)?.let {
                failed.remove(it)
                retired.remove(it)
            }
            domainOf(actualHost)?.takeIf { it != domainOf(working) }?.let { retired.add(it) }
            actualHost = working
            persistLocked(working)
        }
        return true
    }

    private suspend fun refreshLocked(): Boolean {
        val now = clock()
        if (now - lastForcedAt < FORCED_REFRESH_GAP_MS) return false
        lastForcedAt = now
        val text = runCatching { fetcher.get(SCRIPT_URL) }.getOrNull()?.takeIf { it.ok }?.body ?: return false
        val parsed = parseScriptFull(text) ?: return false
        retired.addAll(parsed.retired)
        val nextDomain = domainOf(parsed.actualHost) ?: return false
        if (isFailedLocked(nextDomain)) {
            domainOf(actualHost)?.let { retired.remove(it) }
            return false
        }
        if (parsed.actualHost == actualHost) return false
        domainOf(actualHost)?.takeIf { it != nextDomain }?.let { retired.add(it) }
        retired.remove(nextDomain)
        actualHost = parsed.actualHost
        persistLocked(parsed.actualHost)
        return true
    }

    private fun isFailedLocked(domain: String?): Boolean {
        if (domain == null) return false
        val at = failed[domain] ?: return false
        return clock() - at < FAILED_TTL_MS
    }

    private suspend fun persistLocked(host: String) {
        file?.let { target ->
            withContext(Dispatchers.IO) {
                runCatching {
                    target.parentFile?.mkdirs()
                    val temp = File(target.parentFile, target.name + ".tmp")
                    temp.writeText(host + "\n")
                    if (!temp.renameTo(target)) {
                        target.delete()
                        temp.renameTo(target)
                    }
                }
            }
        }
    }

    private suspend fun ensureLoaded() {
        if (loaded) return
        loaded = true
        val stored = withContext(Dispatchers.IO) { runCatching { file?.takeIf { it.isFile }?.readText()?.trim() }.getOrNull() }
        if (stored != null && isBalancerHost(stored)) actualHost = stored
    }

    internal data class ParsedScript(val actualHost: String, val retired: List<String>)

    companion object {
        /** As published by actualize.js on 2026-11-27. */
        const val DEFAULT_HOST = "api.corevia.ws"
        const val SCRIPT_URL = "https://kodir2.github.io/actualize.js"
        private const val BALANCER_ZONE = "ws"
        private const val FORCED_REFRESH_GAP_MS = 60_000L
        private const val FAILED_TTL_MS = 12 * 60 * 60 * 1000L
        private const val PROBE_LIMIT = 5

        private val PROBE_HEADERS = mapOf(
            "Referer" to "https://ex-fs.net/",
            "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language" to "ru-RU,ru;q=0.9,en;q=0.8",
        )

        private val BUILTIN_RETIRED = listOf(
            "tobaco", "topdbltj", "delivembd", "hostemb", "loadbox", "getcodes", "strvid", "ebder", "framprox",
            "embprox", "bedemp2", "embr", "lessornot", "linktodo", "insertunit", "marts", "ninsel", "embess",
            "luxembd", "domem", "atomics", "namy", "variyt", "zenithjs", "ortified", "nextembed",
            "femd", "datavex",
        ).map { "$it.ws" }

        /** The shape the balancer's own script looks for: `mm.` or `api*.` on some domain. */
        private val HOST_PATTERN = Regex("""^(?:mm|app?i\w*)\.((?:[a-z0-9-]+\.)+[a-z]{2,})$""")

        fun isBalancerHost(host: String): Boolean = HOST_PATTERN.matches(host.lowercase())

        fun domainOf(host: String?): String? =
            host?.lowercase()?.let { HOST_PATTERN.matchEntire(it)?.groupValues?.get(1) }

        /** The `actual = "https://<host>"` of actualize.js, or null when the script is not the one we know. */
        fun parseScript(text: String): String? = parseScriptFull(text)?.actualHost

        internal fun parseScriptFull(text: String): ParsedScript? {
            val host = Regex("""\bactual\s*=\s*["']https://([a-z0-9.-]+?)/?["']""", RegexOption.IGNORE_CASE)
                .find(text)?.groupValues?.get(1)?.lowercase() ?: return null
            if (!isBalancerHost(host)) return null
            val pattern = Regex("""\bre\s*=\s*/(.+)/""").find(text)?.groupValues?.get(1).orEmpty()
            val retired = mutableListOf<String>()
            Regex("""(?<![a-z0-9-])([a-z0-9-]+\\.[a-z]{2,})(?=\||\))""", RegexOption.IGNORE_CASE)
                .findAll(pattern)
                .forEach { retired += it.groupValues[1].replace("\\", "").lowercase() }
            Regex("""\((?:\?:)?([a-z0-9|-]+)\)\(?\\\.([a-z]{2,})\)?""", RegexOption.IGNORE_CASE)
                .findAll(pattern)
                .forEach { m ->
                    val tld = m.groupValues[2].lowercase()
                    m.groupValues[1].split('|').filter { it.isNotBlank() }.forEach { name ->
                        retired += "${name.lowercase()}.$tld"
                    }
                }
            return ParsedScript(host, retired.distinct())
        }

        internal fun answersAsBalancer(body: String, expectedHost: String): Boolean {
            val host = Regex("""\bembedHost\s*=\s*["']([a-z0-9.-]+)["']""", RegexOption.IGNORE_CASE)
                .find(body)?.groupValues?.get(1)?.lowercase()
            return host == expectedHost.lowercase() && Regex("""\bVenomPlayer\b""").containsMatchIn(body)
        }
    }
}
