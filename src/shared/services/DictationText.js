/**
 * DictationText - turns recognised speech into written text by rules, without a model.
 *
 *   DictationText.clean('Ну ээ это типа неплохой фильм, Но я я ждал', 'ru')
 *       → 'Это неплохой фильм, но я ждал'
 *
 * Out go sounds of hesitation («э», «мм», «ах», "um"), words said twice («я я думаю») and the
 * fillers «ну», «типа», «короче», «как бы» where they add nothing. In doubt a word stays: «этого
 * типа», «короче книги», «как бы ни старались», «очень очень». Capitals that the recogniser puts
 * in the middle of a sentence go down, for conjunctions and particles only: «Дюна» is a name.
 */
(function (global) {
'use strict';

const set = words => new Set(words.split(' '));

/** Words after which a comma left by a removed word means nothing, and which are never repeated on purpose. */
const FUNCTION_WORDS = {
    ru: set('а и но да что чтобы как или если когда потому поэтому хотя то же не ни в во на с со у к ко по из за от до для про о об без при под над ' +
        'я ты он она оно они мы вы мне меня его её ему ей их им нам нас вам это этот эта эти там тут так ну вот бы ли'),
    en: set('i the a an to of in on at for with it and but or so if we he she they you this is was my your as not be')
};

/** Written with a capital by the recogniser in the middle of a sentence; none of them starts a name often. */
const LOWERED = {
    ru: set('а и но ну или что чтобы потому поэтому хотя если короче типа вообще просто'),
    en: set('and but or so because if well like')
};

/** Said twice on purpose. */
const DOUBLED = {
    ru: set('да нет очень долго еле чуть много мало тихо вот только едва так сколько давно быстро медленно совсем всё все бла ха тук раз пока ещё еще'),
    en: set('very so really no yes yeah bye ha that had long far many much blah more again too')
};

/** A clause comma belongs before these. */
const CLAUSE = {
    ru: set('а но что чтобы потому поэтому хотя если когда который которая которое которые где зато однако'),
    en: set('but because which who although')
};

const HESITATION = {
    ru: /^(?:э+|э+м+|м{2,}|[хг]м+|а{2,}|а+х+|э+х+)$/,
    en: /^(?:u+h+|u+h*m+|e+rm*|h+m+|m{2,}|a+h+)$/
};

const CONJUNCTIONS = set('но а и ну вот что да потом');
const PRONOUNS = set('я ты он она оно они мы вы это');
/** After a filler these cannot be the word it would belong to («типа комедии», «короче книги»). */
const FREE = set('я ты он она оно они мы вы это этот эта эти не ни всё все тоже также уже ещё еще как так там тут здесь очень просто вообще ' +
    'был была было были есть нет да потом сейчас теперь самый самая самое самые никакой никакая никакое ничего нормально хорошо плохо круто ' +
    'а и но что чтобы когда если где хотя');
const NOMINATIVE_ADJECTIVE = /(?:[кгхшщчж]ий|ый|ая|яя|ое|ее|ые|ие)$/;
const MAYBE_GENITIVE = /(?:[аяыи]|ого|его|ой|ей|ых|их|ов|ев)$/;
const HARD_END = /(?:[^аеёиоуыэюяьйвх]|[аиу]й|[^иы]х|[^оеё]в)$/;
const VERB = /(?:л|лся|лась|лось|лись|ли|ет|ёт|ит|ут|ют|ат|ят|ем|им|ешь|ишь)$/;
const isComparative = word => /(?:ее|ей|че|ше|же|ще)$/.test(word) && !FREE.has(word);
const BECOMES = set('стал стала стало стали стать сделать сделали чуть намного гораздо немного даже ещё еще надо можно мог могла могли был была было были будет');
const ASKING = set('знаю знает думаю интересно понимаю понимает представляю представить непонятно неясно смотря');

const parse = text => text.trim().split(/\s+/).filter(Boolean).map(part => {
    const [, lead, word, tail] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(part);
    return word ? { lead, word, tail } : { lead: '', word, tail: part };
});
const low = token => token?.word.toLowerCase() ?? '';
const endsSentence = token => !token || /[.!?…]/.test(token.tail);
const hasComma = token => /[,;:–—-]/.test(token?.tail ?? '');
const isCapital = word => /^\p{Lu}/u.test(word);
const capital = word => word.replace(/^\p{Ll}/u, letter => letter.toUpperCase());

/** Takes `count` words out and settles the punctuation and the capital around them. */
function drop(tokens, index, count, lang) {
    const [first] = tokens.splice(index, count).map((token, i, all) => ({ ...token, tail: all.at(-1).tail }));
    const before = tokens[index - 1];
    const next = tokens[index];
    if (endsSentence(before)) {
        if (next && isCapital(first.word)) next.word = capital(next.word);
    } else if (endsSentence(first)) {
        before.tail = first.tail;
    } else if (hasComma(first)) {
        // «фильм, ну, хороший»: both commas were about the filler, unless a clause begins here.
        if (hasComma(before)) before.tail = CLAUSE[lang].has(low(next)) ? ',' : '';
        else if (!FUNCTION_WORDS[lang].has(low(before))) before.tail += first.tail;
    }
}

const isAloneInSentence = (tokens, i, count = 1) => endsSentence(tokens[i - 1]) && endsSentence(tokens[i + count - 1]);

/** «ну» says nothing, except in «ну и фильм!», «да ну», «ну и ну». */
function isIdleNu(tokens, i) {
    const next = low(tokens[i + 1]);
    const before = tokens[i - 1];
    if (isAloneInSentence(tokens, i) || ['и', 'же', 'уж', 'погоди'].includes(next)) return false;
    if (low(before) === 'да' && !before.tail) return false;
    return !(low(before) === 'и' && low(tokens[i - 2]) === 'ну');
}

function isIdleTipa(tokens, i) {
    const before = low(tokens[i - 1]);
    const next = tokens[i + 1];
    // «такого типа», «что-то типа»; at the end nothing tells «типа» from a real word.
    const word = low(next);
    if (!next || endsSentence(tokens[i]) || /(?:ого|его|-то)$/.test(before) || ['и', 'а', 'но'].includes(word)) return false;
    // The film «Типа крутые легавые».
    if (word === 'крутые' && low(tokens[i + 2]) === 'легавые') return false;
    // «он типа герой» against «это типа Матрицы»
    if (FREE.has(word) || PRONOUNS.has(before) && (VERB.test(word) || HARD_END.test(word))) return true;
    // «неплохой фильм» against «старой комедии»
    if (word.endsWith('ой')) return !/[ыи]$/.test(low(tokens[i + 2]));
    return NOMINATIVE_ADJECTIVE.test(word);
}

function isIdleKoroche(tokens, i) {
    const before = tokens[i - 1];
    const next = tokens[i + 1];
    const word = low(next);
    if (!next || endsSentence(tokens[i]) || ['чем', 'говоря', 'всего', 'некуда'].includes(word)) return false;
    const isJoined = low(before) === 'и' && isComparative(low(tokens[i - 2]));
    if (isJoined || !endsSentence(before) && isComparative(low(before))) return false;
    const isSetOff = endsSentence(before) || hasComma(before) || CONJUNCTIONS.has(low(before));
    if (isSetOff) return hasComma(tokens[i]) || FREE.has(word) || !MAYBE_GENITIVE.test(word);
    if (hasComma(tokens[i])) return false;
    if (PRONOUNS.has(low(before))) return FREE.has(word) || VERB.test(word);
    return !BECOMES.has(low(before)) && (PRONOUNS.has(word) || word === 'вообще');
}

function isIdleKakBy(tokens, i) {
    if (low(tokens[i + 1]) !== 'бы' || tokens[i].tail) return false;
    const next = tokens[i + 2];
    const word = low(next);
    if (!next || endsSentence(tokens[i + 1]) || ['не', 'то', 'там', 'хотелось', 'чего', 'это'].includes(word) || PRONOUNS.has(word)) return false;
    // «как бы актёры ни старались», «как бы сказать», «не знаю, как бы они справились»
    if (tokens.slice(i + 2, i + 6).some(token => low(token) === 'ни') || /(?:ть|ться|ти|чь)$/.test(word)) return false;
    const before = tokens[i - 1];
    if (ASKING.has(low(before))) return false;
    if ((endsSentence(before) || hasComma(before)) && /л[аои]?(?:сь|ся)?$/.test(word)) return false;
    const end = tokens.slice(i).find(endsSentence);
    return !end?.tail.includes('?');
}

/** How many words of a filler start at `i`, 0 when there is none. */
function fillerAt(tokens, i, lang) {
    if (lang === 'ru') {
        switch (low(tokens[i])) {
            case 'ну': return Number(isIdleNu(tokens, i));
            case 'типа': return Number(isIdleTipa(tokens, i));
            case 'короче': return Number(isIdleKoroche(tokens, i));
            case 'как': return isIdleKakBy(tokens, i) ? 2 : 0;
            default: return 0;
        }
    }
    // English fillers have honest meanings, so both commas have to be there: ", you know,"
    if (!endsSentence(tokens[i - 1]) && !hasComma(tokens[i - 1])) return 0;
    if (low(tokens[i]) === 'like' && hasComma(tokens[i])) return 1;
    const pair = `${low(tokens[i])} ${low(tokens[i + 1])}`;
    return (pair === 'you know' || pair === 'i mean') && hasComma(tokens[i + 1]) ? 2 : 0;
}

/** How many words from `i` on are said again right after, 0 when none are. */
function repeatAt(tokens, i, lang) {
    for (let length = 3; length > 0; length--) {
        const said = tokens.slice(i, i + length);
        const again = tokens.slice(i + length, i + 2 * length);
        if (again.length < length || said.some((token, n) => low(token) !== low(again[n]) || !/^\p{L}/u.test(token.word))) continue;
        if (again.some(token => token.lead) || said.some(endsSentence) || said.every(token => DOUBLED[lang].has(low(token)))) continue;
        // «длинный, длинный» is said for effect, «я, я думаю» is not.
        if (said.every(token => !hasComma(token)) || said.every(token => FUNCTION_WORDS[lang].has(low(token)))) return length;
    }
    return 0;
}

const isHesitation = (tokens, i, lang) => HESITATION[lang].test(low(tokens[i]))
    // «35 мм»
    && !(/^(?:м+|m+)$/.test(low(tokens[i])) && /^\d/.test(low(tokens[i - 1])));

function isStrayCapital(tokens, i, lang) {
    const word = low(tokens[i]);
    if (tokens[i].lead) return false;
    // «вариант А»: a single letter goes down only where a clause begins.
    if (word.length === 1 && i > 0 && !hasComma(tokens[i - 1])) return false;
    return LOWERED[lang].has(word) || HESITATION[lang].test(word);
}

/**
 * @param {string} text - what was recognised
 * @param {'ru'|'en'} lang
 * @param {boolean} [startsSentence] - false when it goes on a sentence already begun
 */
function clean(text, lang, startsSentence = true) {
    const tokens = parse(text);
    tokens.forEach((token, i) => {
        const isInside = i > 0 ? !endsSentence(tokens[i - 1]) : !startsSentence;
        if (isInside && isStrayCapital(tokens, i, lang)) token.word = low(token);
        // A phrase cut off before its end comes without capitals. «т. д.» ends nothing.
        else if (!isInside && i > 0 && tokens[i - 1].word.length > 1) token.word = capital(token.word);
    });
    for (let i = 0; i < tokens.length;) {
        if (isHesitation(tokens, i, lang)) drop(tokens, i, 1, lang);
        else i += 1;
    }
    for (let i = 0; i < tokens.length;) {
        const count = fillerAt(tokens, i, lang);
        if (count) drop(tokens, i, count, lang);
        else i += 1;
    }
    for (let i = 0; i < tokens.length;) {
        const count = repeatAt(tokens, i, lang);
        // The first saying keeps its capital, the last one its punctuation.
        if (count) {
            tokens[i + count].word = isCapital(tokens[i].word) ? capital(tokens[i + count].word) : tokens[i + count].word;
            tokens.splice(i, count);
        } else i += 1;
    }
    if (startsSentence && tokens[0]) tokens[0].word = capital(tokens[0].word);
    return tokens.map(({ lead, word, tail }) => lead + word + tail).join(' ');
}

/** Whether what is written after `before` begins a sentence. */
const startsSentence = before => !before.trim() || /(?:[.!?…]["»)]*\s*|\n\s*)$/.test(before);

/** `text` with the spaces it needs between `before` and `after`. */
function fit(before, text, after) {
    if (!text) return '';
    const lead = before && !/[\s(«"„[]$/.test(before) ? ' ' : '';
    const tail = after && !/^[\s.,!?…:;)»"\]]/.test(after) ? ' ' : '';
    return lead + text + tail;
}

/** A phrase cut off before its end, put between two sentences, gets its full stop. */
const close = (before, text, after) =>
    (startsSentence(before) && /^\s*[«"„(]?\p{Lu}/u.test(after) && /[\p{L}\p{N}]$/u.test(text) ? `${text}.` : text);

const DictationText = { clean, startsSentence, fit, close };
global.DictationText = DictationText;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { DictationText };
}
})(globalThis);
