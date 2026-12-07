package app.seans.tv.player.session

import android.content.Context

/** How the player handles an episode's opening/recap. Matches the extension's `INTRO_MODES`. */
internal enum class IntroSkipMode(val key: String, val label: String) {
    BUTTON("button", "Кнопка"),
    AUTO("auto", "Автоматически"),
    OFF("off", "Выкл");

    companion object {
        fun fromKey(key: String?): IntroSkipMode = entries.firstOrNull { it.key == key } ?: BUTTON
    }
}

/** How the player handles closing credits and next episode. Matches `CREDITS_MODES`. */
internal enum class CreditsSkipMode(val key: String, val label: String) {
    COUNTDOWN("countdown", "Таймер (8 с)"),
    BUTTON("button", "Кнопка"),
    OFF("off", "Выкл");

    companion object {
        fun fromKey(key: String?): CreditsSkipMode = entries.firstOrNull { it.key == key } ?: COUNTDOWN
    }
}

internal interface PlayerPreferencesStore {
    var nightAudio: Boolean
    var introSkipMode: IntroSkipMode
    var creditsSkipMode: CreditsSkipMode
}

internal class InMemoryPlayerPreferences(
    override var nightAudio: Boolean = false,
    override var introSkipMode: IntroSkipMode = IntroSkipMode.BUTTON,
    override var creditsSkipMode: CreditsSkipMode = CreditsSkipMode.COUNTDOWN,
) : PlayerPreferencesStore

internal class SharedPlayerPreferences(context: Context) : PlayerPreferencesStore {
    private val prefs = context.applicationContext.getSharedPreferences("seans_player_prefs", Context.MODE_PRIVATE)

    override var nightAudio: Boolean
        get() = prefs.getBoolean("night_audio", false)
        set(value) { prefs.edit().putBoolean("night_audio", value).apply() }

    override var introSkipMode: IntroSkipMode
        get() = IntroSkipMode.fromKey(prefs.getString("skip_intro", null))
        set(value) { prefs.edit().putString("skip_intro", value.key).apply() }

    override var creditsSkipMode: CreditsSkipMode
        get() = CreditsSkipMode.fromKey(prefs.getString("skip_credits", null))
        set(value) { prefs.edit().putString("skip_credits", value.key).apply() }
}
