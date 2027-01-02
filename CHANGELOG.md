# Changelog

Pending work is in the open Unreleased block; each release below is collapsed.
The extension manifest is the source of truth for the Chrome build version; `package.json`
keeps npm-compatible three-component semver metadata.

<details open>
<summary><strong>Unreleased</strong></summary>

### Docs

- The installation guide says what the current Extension Hub says when a folder without Screening is connected, and how to bring Screening back when it has disappeared from Chrome: an installed extension has no «Установить…» button to repeat. Both READMEs name the menu item that connects a folder in a hub that has just been installed.

</details>

<details>
<summary><strong>1.8.6</strong> — updates that are not missed, and Extension Hub for the Mac</summary>

### Added

- Extension Hub for the Mac (Apple processor, macOS 15 or later). The offer to install the hub, the settings page and the popup give the file for the computer they run on and say what macOS asks at the first start. MediaPlayer exists for Windows only, so the settings page does not offer it on a Mac.
- Automatic updates can be switched in the window of Extension Hub 2.2.0 too: it is the same choice as in Settings → Updates.

### Fixes

- A finished update is no longer missed. Extension Hub had already replaced the files, and Chrome loaded them only hours later; the extension now notices the new version at once. The updater is Extension Hub 2.2.0.
- The announcement of a screening no longer waits without end when Chrome does not start the extension's service worker. «Проверка бота…» ends after 15 seconds and «Отправляем анонс в Telegram…» after 75; the window then says that the extension does not answer, and to look in the channel and restart Chrome before sending again.

### Docs

- The installation guide shows the new window of Extension Hub, and the Mac has a guide of its own: [docs/install/mac.en.md](docs/install/mac.en.md).
- The project page and the installation guide are in two languages, with «English | Русский» links at the top of each. [README.ru.md](README.ru.md) covers the features, installation, updates and data; the developer sections stay in the English README. The English guide ([docs/install/README.en.md](docs/install/README.en.md)) has its own pictures and explains the Russian buttons of Extension Hub.

</details>

<details>
<summary><strong>1.8.5</strong> — «Ровная громкость», Alloha without its adverts, patience with a slow connection and an installation guide</summary>

### Fixes

- The photo viewer shows every photo where TMDB does not open. The way round through the project's proxy worked for the first photo only; the ones after it stayed empty. Once TMDB is known to be out of reach, the viewer asks the proxy at once.
- Portraits of people come through the same proxy: their size (`h632`) was missing from its list. This also needs the `tmdbImageProxy` function deployed.
- The New Year sign on Home takes its new height in the next frame after the window's width changes, so Chrome no longer reports «ResizeObserver loop».
- «Ночной звук» in the player is now «Ровная громкость» and does what it is for: quiet voices get louder, explosions and music quieter. The choice made before is kept.
  - It works the same at any volume. The old one levelled the sound after the volume of the player, so at a low volume, the usual one at night, it evened nothing out and only made loud scenes louder.
  - It stays on when the next episode opens and when the source changes; before, the sound went back to normal until the first click, and every source had a switch of its own.
- Alloha's player, which KinoGo and Ex-FS use too, no longer plays its adverts inside the extension. Without an ad blocker they ran out of sight while the film stood still for about 20 seconds, once soon after the start and again further on, and one that loaded before the film took its place: the player then said that the source does not give the video.
- A slow connection no longer loses a source that is still loading. The player gave Alloha, KinoGo, Ex-FS and Collaps up after about 15 seconds, although the first part of the video was on its way; now it waits while the video keeps arriving, up to two minutes.
- «Диагностика» in the admin panel says more about video sources and holds less noise:
  - A source that failed comes with the HTTP status, the site and the error's own words, where they are known. Addresses and keys are never sent.
  - A stream that broke off has its real reason; six of them were written down as «неизвестно».
  - Chrome's harmless «ResizeObserver loop» notes are no longer collected.
  - Failures met by `npm run test:live:player` are no longer stored as a viewer's.
- `npm run test:live:player` makes sure the source it picked is the one that plays. A press that missed the list, or the last frames of the source before, used to give a false result.
- The updater is Extension Hub 2.1.1. The folder for the extension can be chosen before the installation: any place will do, the hub makes a `MovieList` folder there and shows the path. A folder with other files used to be refused with «В папке нет manifest.json».

### Docs

- A new guide shows the installation step by step in plain Russian, with a picture for each step ([docs/install](docs/install/README.md)). It covers the blue Windows warning, choosing your own folder before the installation, the folder window and what to do when a step fails, including the missing manifest message of Chrome and of the updater, and is linked at the top of the README.

</details>

<details>
<summary><strong>1.8.4</strong> — news as an issue of the day, «Прокат» on worldwide grosses and a volume that stays as it was set</summary>

### Features

- «Новости» open as an issue of the day instead of one long list. The main news stands on top with a large picture; below it are the films and series with several pieces of news, each with how its story went on, then new trailers, release dates, short news and anime. Every news item stands in the issue once.
  - Lists, games and advertising stay out of the issue. «Не вошло в выпуск» at the end shows them all and says why.
  - «Лента» beside it is the full feed by day, now in dense rows. The choice is remembered, and a search always looks through the feed.
  - News opens in the middle of the window, on a page of its own with large text and the feed dimmed behind it. The headline comes first, then the picture or the trailer and the text; after them the film, the other outlets, the earlier news about the same film and the next news. The arrows beside the page go on without closing it, and the feed keeps its place.
  - Keys: J and K move through the news, O opens, M marks as read, the arrows turn the open news and Escape closes it.
  - A streaming service's chart of old titles and lists that hide behind an ordinary headline stay out of the issue too. Two release dates no longer make a section of their own, and short news have pictures.
  - «Главное» at the side and its setting are gone: the issue does that work.
- «Прокат» is made anew, on worldwide grosses from TMDB. The Numbers, where the page used to read the US chart, no longer lets programs in.
  - «Сейчас в кино» lists the twenty films of the last 60 days with the highest worldwide gross. A line on each bar is the budget, and a figure beside it says how many times the film has earned it.
  - A chosen film opens beside the list, in a narrow window under its row: its gross against the budget in words, its place in its year and of all time, the days since its release.
  - «Год» shows the twenty main films as a map where the area is the worldwide gross. A genre lights up its films and lists all of them; each genre has its share. Bars open any of the last twelve years.
  - «Рекорды» say how far this year's films are from the next place and show which of the hundred you have seen, with your scores.
  - The page keeps what it has read: a second visit draws at once and asks TMDB again only after 12 hours, for the year and the records after a day.
  - «Кто идёт быстрее» draws the worldwide gross of the five leaders by day in release. The chosen film has a dot for every day; under the pointer, a finger or the arrow keys the chart tells the sum of that day, the gain since the day before and what the other films had by then. The sums come from TMDB's change log: a large dot is a sum its users wrote that day, a small one and «≈» an estimate between two of them.
  - Gone from the page: weekend charts, grosses by country and the US part of a gross. TMDB has one worldwide sum per film.
  - Home's «Сейчас в кино» and a film's place on its page follow the same charts.
- The Numbers is gone from the extension: the film page's «Подробнее о деньгах» with the growth chart, disc sales and the US and foreign parts, the daily background refresh, the saved data and the access to the site. «Деньги» keeps the sums Kinopoisk has and the film's place in «Прокат».
- The news collector knows which film or series a piece of news is about, so «Гарри Поттер», "Harry Potter Season 2" and "Harry Potter" meet in one story, and it notices the release dates news names.
- The collector can write Russian headlines and short retellings with DeepSeek. This is off by default because it spends the balance of the DeepSeek key (`NEWS_AI_DIGEST`).

### Fixes

- The volume stays as it was set when a film starts and when the next episode opens. On Alloha, KinoGo and VidLink the sound went to 0%: the provider muted its video a few milliseconds after the player had set the volume, or while the stream was loading, and the player did not notice.

</details>

<details>
<summary><strong>1.8.3</strong> — one design for every page, a rebuilt film page, faster loading, a player that keeps the viewer's place, voice input in reviews and a new Popcorn</summary>

### Features

- Bookmarks is rebuilt around the copies of your lists this browser keeps. The page draws them before the sign-in is known, with every name and poster in the first frame. On the test stand a second visit takes 0.17 s and asks for no films. Bookmarks are read from the database once an hour and collections on every visit, because every change made in this browser is in the copies already. A second tab shows a press in under half a second without reading anything.
  - Films are read as light cards (a dozen named fields instead of whole documents of 15–66 KB), and a film without a document gets its name from Kinopoisk instead of a bare number.
  - A press on a card changes that card and nothing else: the focus, the pictures, the open picker and the card's place in the list stay. A new order applies when a tab or a sorting is chosen.
  - Group actions are one write with one «Отменить», and a page closed right after a press loses none of them.
- «Назад» returns to the place a film was opened from: the filters, the opened collection, the tab, the loaded pages and the scroll position on Search, the catalogue, Studio, Ratings, Bookmarks, News, Box office, Calendar, Profile, Random and the person page. An opened collection is a step of «Назад», and each search of the Search page is one too. The page is drawn down to that place at once: on the test stand the way back takes 0.4–0.9 s on Home, Ratings and News.
- Films and people are real links everywhere: the middle button, Ctrl+click and «Копировать адрес» work on film cards, the hero of Home, «Случайный», history rows and names of raters. A film known only from TMDB has an address too, which finds it on Kinopoisk.
- Statuses, the heart, collections and ratings change on the page at once and the notice offers «Отменить», which puts the whole stored record back. Nothing asks for confirmation before taking a status off. A hidden story and «Прочитать все» of News, the search history, a film taken out of Random's pool and a title hidden in the Calendar can be taken back the same way.
- Every press is felt. What can be pressed sinks a little under the pointer at once and comes back when it is let go, on every page and in the popup. The heart, the stars, «Оценить», episode ratings and achievements spring back livelier, and the icon of a switch that was turned on pops. 64 of 80 kinds of controls used to show nothing, and some buttons swelled by 18% instead. Buttons, fields, lists and sliders that did not answer to the mouse over them do now. With reduced motion a control only dims.
- The mark of the open tab and of a chosen option slides to the next one. A tab that the edge of a narrow row cuts comes into view when it is pressed.
- Windows, menus and notices come and go by one rule, in a tenth of a second; some appeared and vanished within a frame. The page under a window no longer scrolls. Every window closes by Escape and by a press beside it and gives the focus back, and text selected in a field and let go outside no longer closes it.
- Notices stand in a stack of up to three instead of replacing each other. They wait while the pointer is on them or the tab is hidden, and a longer text stays longer.
- «Сообщить об ошибке» is an item of the account menu, and a guest finds it in Settings beside «Что нового»; the blue handle at the left edge of every page is gone. The window keeps the text and the picture when it is closed or the message does not get through, takes a picture from a file, the clipboard or a drag, and makes a screenshot over 5 MB smaller instead of refusing it. It speaks both languages.
- Settings apply at once. There is no «Сохранить» and no question about unsaved changes: a switch, a choice, a slider or the language works from the press, even when the page is left in the same second, and the whole row of a switch can be pressed. When a setting cannot be kept, the control goes back and a notice says so. «Сбросить настройки» is a row of its own at the end of «Дополнительно».
  - The page shows its last values in the first frame, and nothing on it moves while it loads. The sections of updates and MediaPlayer used to grow by 103px and 55px, and «Интеграции» by a line under each site.
  - In the MediaPlayer section the folder, the days and the indexers apply at once too. The program is looked for when the section is opened, every action tells its result where it was pressed, and an indexer names its language and categories in words. The last one of the search cannot be switched off.
  - A guest finds «Войти» in the sections of News and the TV.
- «Календарь» in «Моё» shows how many episodes and premieres are out today, until the Calendar is opened. The count existed before and was never filled.
- «Забыли пароль?» in the sign-in window of every page; only the popup could send that letter. The typed address stays between the views of the window, a mistake leads to its field and its text leaves with the first correction, and both windows say why a letter was not sent.

- Voice input in the short opinion and the review of the rating dialog, on the film page, in Ratings and in the popup. The microphone in the corner of the field writes what you say at the cursor, word by word, in the language of the interface.
  - The speech is recognised by Chrome on this computer, never on a server, and without the internet once Chrome has downloaded the language: one time, about 120 MB for Russian and 200 MB for English. The extension itself did not grow.
  - A finished phrase is cleaned: «э» and «мм», words said twice, and «ну», «типа», «короче», «как бы» where they add nothing. In doubt a word stays, and «Вернуть как было» brings the spoken text back.
  - A second press, Escape, typing by hand or a minute of silence ends the recording, and the last words are still written. The film and the radio stand while the microphone is open and go on after it.
  - Chrome cannot ask for the microphone in the popup, so the first time a button there opens the film's page with the same draft; allowed once, it works in the popup too. Every refusal says what to do: a forbidden, missing or busy microphone, no internet for the first download, no room left in the text.
  - The two fields grow with their text up to half of the window.

- Popcorn, the pixel mascot, is made anew: he lives on the whole page, answers more of what happens and can be played with. He is **off by default**, also for those who saw the earlier one, and «Сбросить настройки» switches him off; while he is off, only the example in Settings loads anything of him. Settings → «Маскот» switches him on in every open tab at once.
  - His home is the top bar. From there he floats down under an umbrella, walks along the lower edge of the window, leaps and flies up to film cards and sits on them, twice as large as in the bar. He steps aside when the pointer goes for something he stands in front of, and is where he was left on the next page of the tab.
  - He can be stroked, pressed, held down like a spring, picked up, shaken and thrown. A fall from high up knocks him out and spills popcorn, which he gathers himself.
  - Three games open from his menu (the right mouse button, or the button beside him): a ball he brings back, «Лови зёрна», where kernels thrown farther and higher bring more points, and hide and seek behind the cards of the page, with records. Escape ends a game.
  - Time together makes friends: ten levels open six tricks and five hats. The friendship never falls and is kept only on this computer.
  - He answers high and low scores differently, a film added to a list or taken off it, an achievement, a won or lost game, a finished download, the connection lost and found, a change of theme, long fast scrolling, typing in a search field, a page that loads or fails and an empty list. He wears a nightcap at night and a red cap in the New Year season.
  - During a film he sits beside the player in his glasses, and he is gone in full screen.
  - A film card dropped on him goes to «Буду смотреть» with «Отменить» in the notice; a film that already has a status keeps it. For this a poster or a title pulled up or down out of its row is dragged by the browser; sideways the row scrolls as before.
  - Settings show him live and let you choose his size, a calm mode (he stays in the bar) and quiet sounds, which are off at first. Broadcasts and board games always have the calm mode, with reduced motion he stands still in the bar, and a bar too full for him hides him.

- One design for every page («вариант А»). Text is Inter and headings are Onest, both bundled in `src/shared/styles/fonts.css`, so Windows no longer falls back to Segoe UI and Profile, Ratings, Settings and «Сеанс года» stopped loading fonts from Google. Cards, menus, dialogs, hints and the top bar are solid surfaces with a thin line instead of see-through glass, and a dialog darkens the page without blurring it. The top bar is 56px tall and lines up with the 1280px page column. From 641 to 1024px its sections shrink to icons with their names in a tooltip, and a menu button takes over at 640px and below.
- Film cards in rows and grids have no frame: the poster, one line of title and one line of year and genres. A poster on Home, the catalogue, the studio page and Search shows one score with its source, Kinopoisk or else IMDb, and your own rating under the ⋮ button. The ⋮ button is always visible: «Избранное», «Смотрю», «Просмотрено» and «Буду смотреть», with the film's saved status. The whole card opens the film, while the buttons on the poster keep their own click.
- Home and the film page show the film's own frame, blurred, behind the top of the page. On Home it follows the film picked in «Топ недели».
- The film page is rebuilt. Its first screen says everything that matters: the poster, one plate with the scores of Kinopoisk, IMDb and the viewers here, «Смотреть», your status with the heart and «Оценить» stand in a column that stays in view, and beside it the title, one line of year, countries, genres, length and age, and the description, which opens in place. In a narrow window the same parts stand in one column with a small poster.
  - «О фильме» is four groups: who made it, when it came out, what critics say, what it earned. Sums are short («$166,6 млн») with the rest behind «Подробнее о деньгах», people and studios are links, long lists end in «и ещё 18», and nothing said at the top is repeated.
  - «Видео и кадры» is one mosaic: the trailer large, two more videos and the first stills. «Видео» and «Кадры» show everything of one kind.
  - «Оценки пользователей» begins with the average, the number of scores and how they spread from 1 to 10. Reviews are cards; a score without words is a short row under them, yours first and called «Вы». A new or changed rating redraws only itself, and reactions to a bare score are shown as counts.
- A series opens on «Серии», with the next episode under its title and how much is watched under the watch button. An episode is one row: still, date and length, the audience score with a bar against the season, your rating, «Просмотрено» and «Смотреть». A season of more than 30 episodes is split into ranges with a field that goes to an episode by number. A series of more than six seasons has a season menu with previous and next buttons. Marking an episode offers to mark the earlier ones of the season, all in one write.
- Ratings, Bookmarks, Search, the catalogue, Random, Person, Studio, Box office, News, Live, Calendar, Profile, Downloads, Settings, the admin panel and the popup all use the shared page frame, header, tabs and controls. Bookmarks has tabs with counts and switches for the kind and the view. Random's pool and marathon are single lists of rows. News shows «Главное» beside the feed on wide screens. The chess and Battleship lobbies share one layout. The games rail names its games and lies above the board in a narrow window. Settings reads as sections with one row per choice. The popup has a 52px header, a switch between everyone's ratings and yours, and one message bar.
- The person page shows the dates, the birthplace, other names and the biography beside the photo; they used to stand below each other with the right half of the page empty. A long biography is cut after six lines and opens in place. In a narrow window a small photo stands beside the name, and a missing photo takes a small place at every width. An actress is called «Актриса», and the English page names professions in English.
- Profile is one column with a 168px cover and the 104px photo, still the only circle in the interface. Without a cover the photo, the name and the numbers stand in one row from the top of the page, where a grey box as wide as the window used to be, and a profile without favourite films shows one invitation instead of five empty frames. The edit window previews the banner and photo. The achievements frame picker shows your photo inside the frame.
- Downloads shows the storage as one card with the disk's bar. A download's state is a tag beside its title. A series row tells how much of it is on disk and about how long the rest will take. A paused download and the «MediaPlayer не отвечает» banner are yellow, apart from failures in red.

- A torrent of a series goes on to the next episode. The arrows, «Серии» and the card «Следующая серия» take a copy that is already on this computer, else the same release, else the same group's release of that episode. Near the end of an episode the releases are looked for quietly, so the next one starts without a search. When none of them has the episode, the list opens and says so.
  - The panel lists the releases that hold the chosen episode, names the episode and gives the size of its one file («серия ≈2,1 ГБ») instead of the whole season's. Later seasons have releases too: the search asked for the year of the first season, and MediaPlayer dropped everything newer.

### Fixes

- A provider key revoked in the admin panel leaves the list. It used to stay there as «Отключён», and pressing «Отозвать» again reported a failure because its secret had already been destroyed. A repeated revoke now succeeds, a revoked value can be added again, and a real failure writes its cause to the function's log.
- Ratings and reviews are not lost any more.
  - What is typed in the rating dialog is kept as a draft from the first letter, whether the dialog is closed by Escape, by a press beside it or with the page. The next opening of the film brings it back.
  - «Сохранить» closes the dialog at once. If the write fails, the page shows the old rating again and one button reopens the dialog with the text. A write cut off with its page is finished by the next page of the extension.
  - The stars do not wait for the stored rating, and a score given alone keeps the stored comment and review; the rating card at the end of a film could erase them. A rating deleted in another tab is gone from the dialog too.
  - A deleted rating leaves the film page and the popup at the confirmation, and comes back if the database refuses.
  - The popup rates films in the same window. It opens in the frame of the press instead of after a read of the database, the card shows the new score at once, and a text typed into it outlives a closed popup. A whole card of the popup opens its film, and a refresh no longer redraws the list under the pointer.
- The heart is independent of the status. Taking a status off used to delete the whole record with its heart and note, the heart of the film page could not be taken off, and two statuses could look chosen at once. Statuses set on Search were stored under a text number and disappeared after a reload; such records are moved to numbers once.
- A change of a status, a heart or a collection is kept in the browser until the database has it, so leaving the page right after a press no longer loses it, and Bookmarks shows it in its first frame. Changes of one film are written one after another, and after a failure the page shows what is stored.
- A page that could not load says so. When the database does not answer, reads are repeated for up to 8 seconds over a new connection and then fail; before, Firestore answered with an empty result, and Bookmarks, Ratings, the Calendar, Profile and reviews showed «nothing here» and even saved it. All pages share one card with the reason, «Повторить» and a technical note behind a disclosure. Loaded lists stay on screen with a line «not refreshed» or «not continued» beside them, and everything visible is repeated by itself when the internet returns.
- A guest sees an invitation to sign in on Ratings, Bookmarks, Calendar, News, Profile, Search, the marathon and the film page instead of an error, an endless «Загрузка…» or an empty page: a card with «Войти» and «Создать аккаунт» over a still outline of the page, with a line about what an account gives there. The page goes on after the sign-in: a search typed by a guest runs with the words of the address. A saved sign-in that is slow to return is not taken for a guest.
- Signing in with Google no longer replaces the name and photo chosen in the profile with Google's, in the extension's pages and in the popup. A new profile is created once even with several pages open, an approval given meanwhile is seen at once, and every refusal has its own text.
- A rated film opens from the copy this browser keeps: 0.3–0.4 s instead of 1.1 s on a slow network (test stand, 180 ms latency). One field without a value failed the write of the shared copy, the browser's own copy was dropped with it, and every opening loaded the film anew.
- A rated film opened for the first time in a browser shows itself after about 0.55 s instead of 1.2–1.4 s on a slow network (test stand, 180 ms latency): the shared copy is asked for while Firebase confirms the sign-in, and is drawn without waiting for Kinopoisk. A database that stays silent holds the page for 1.5 s; it used to leave it empty for about 10 s.
- The film page shows your score and the bookmark in the same frame as the film, and «Оценить» works in it. On a slow network (test stand, 180 ms latency) the film came after 0.3 s, a working button after 0.5–1 s and the marks after 0.9–1.6 s; now all of it stands after 0.2–0.45 s, or after 0.5–0.7 s for a film this browser does not keep.
  - A rating or a status given before the sign-in is confirmed stays on the page. It was saved, but an older answer of the database could replace it on the screen.
- «Похожие» says that it did not load and offers «Повторить» when TMDB does not answer; the section used to disappear. TMDB is asked while Kinopoisk's page is still loading, loading starts one screen earlier, and films of a short Kinopoisk list are not lost when TMDB adds to it.
- Watching starts sooner. «Смотреть» on a card and «Продолжить» used to wait for everything about the film and then half a second more before they asked the first source; sources are now looked for as soon as the film is on the page. On the test stand with delays of a real network the source is in the player after 0.9–1.1 s instead of 2.4–2.8 s, and 0.04 s after «Смотреть» on an open page instead of 0.8 s.
  - A player closed while it was still looking for a source stays closed, and «Смотреть» pressed again works at once.
  - After a finished episode «Смотреть» asks the fresh film what comes next: an older copy could offer the same episode again.
- The player keeps the viewer's place.
  - «Продолжить» starts what the button names, from the place it names. A film started over on sources that keep no place of their own, and an episode chosen before the player was closed could win over the button.
  - Another source, a torrent included, goes on from the moment the last one was left at, and its first seconds are not written over that place while it is still on its way there. «Смотреть с 45:00» of Downloads starts at 45:00; it started at zero and erased the place.
  - Closing the player ends the countdown to the next episode, which used to open it in the closed player. An episode chosen after closing opens the player instead of an empty window.
  - An episode in the extension's own video (torrents, AnimeGo, DreamCast) is marked as watched at its end again: a report of the page cleaner every 30 seconds broke its tracking. The time of an advert is no longer saved as the film's place.
  - «Следующая серия сама» and «Титры» of the player's settings also rule the page's card «Следующая серия»: no card at all, a card without a countdown, or one with it.
  - Episodes of VidLink and VidFast continue from their place too and offer the next one at their end. Before, every return started them at zero.
- Full screen shows the whole player, not only the picture: the title, the episodes, the source, the rating and «Следующая серия» stay over the film, and the next episode opens without leaving it. The countdown used to run unseen under the picture, and the next episode and the player's own «Серии» button dropped out of full screen.
  - Space right after «Смотреть» pauses the film; the focus stood on «Закрыть», so it closed the player. Keys keep working after an episode changes.
  - The rating card over the film has one width before and after a score; its sides were pressed together until a star was chosen, because it took its width from its words.
  - One offer of the next episode at a time: the player's own button gives way to the card. The card and the rating share one corner above the player's row, and «Продолжаем с 24:50» no longer covers the title.
  - The small window in the corner tells a pause from playing whatever made it, counts down to the next episode and starts it at once with ▶. An episode that starts by itself stays there instead of opening the player over the page. In a narrow window it no longer runs over the edge, and the light behind the player no longer tints it.
- The player's list and arrows, «Следующая серия» and «Продолжить» know an episode from the hour it is out. When two episodes came out on one day, the list still showed one and offered the second as the next to come, because the catalogue's short summary lags behind the season's own dates. The dates of a loaded season now correct it.
- A source that does not open gives way at once. Chrome's own error page reports «loaded» too, so a dead site held a grey page for 15 seconds; now a source counts as open when the extension's player answers from it. On the test stand the next source plays 1.4 s after «Смотреть» instead of 15.4 s, and when none opens the player says so after 2.2 s instead of 27 s. The dark card covers the player whole and names the source being loaded.
  - Errors of a source are in plain words and in the interface's language: «Не удалось получить видео с «Kodik».», «На «Kodik» этого видео нет.», «Нет подключения к интернету.» instead of a raw error. The notes about HDRezka, the torrent card, «Ночной звук» and the parts of a film had no English text at all.
  - «Запомнить выбор» covers the source too: with the switch off it is neither kept nor used, like the dub and the quality, and the old choice comes back with the switch.
- A special episode is no longer swapped for a regular one. No online source has specials, and one opened from the page or a link played another episode under its name and took the place in the series. The page now says so and offers a torrent, the player's list shows specials only from torrents, and a special counts as the place only once it plays.
- An episode opened anew starts from its own place. In Kodik, AniLiberty, Dream Cast and AnimeVost it started where the last episode had stopped: the player kept one place for a whole title beside the page's own.
- Seasonvar no longer plays another show whose name only begins with the one you opened: «Гарри Поттер» of 2026 played «Гарри Поттер: Турнир факультетов Хогвартса». A season listed there under its own name («Гарри Поттер и философский камень») is found by it.
- A source without the asked episode says «На «Kodik» нет серии S1E4.» and offers another one. Seasonvar and Kodik played another episode or another season under its name, and four sources showed a grey line without a button. An automatic start passes such a source by, and its end says «Этой серии нет ни в одном проверенном источнике.»
  - An episode chosen in an open player starts by the same way as «Смотреть»: a video that does not open gives way to the next source. It used to end in a lone «Повторить».
- The sound and the speed stay as they were set. One volume serves every source and every visit; a mute lasts while the page is open and no longer silences the next visit. The speed belongs to the title, like the dub and the quality, and there is 1.75×. A broadcast and a watch room play at the normal speed, so nobody runs ahead of the others.
  - The picture shows what a key did: the seconds of a seek add up («+15 с»), `<` and `>` show the speed, M the sound. Every seek was announced as ten seconds.
- Kodik, AniLiberty and AnimeVost remember the dub and the quality of a title; the choice was written and never read. A dub that lacks the episode, or does not open, says so and leaves the film playing; Kodik used to play the first episode of such a dub.
- Another quality keeps the place, and the last frame stands until the new picture comes; it was black, and a second press threw the film back to its beginning. Automatic quality returns to a better picture after three minutes without a stop if the connection holds it, in the players of Allplay, Venom and Cinemar too. It only ever went down. «Авто» can be chosen again.
- AnimeVost plays. It had never opened since it was added: its files were handed to the player under a type it does not know.
- One list over the picture at a time: the settings, the keys, the episodes, the sources and «Вместе» take each other's place. A press on the picture closes the open one and the film plays on, where it used to pause under an open menu. Escape closes the list wherever the focus is, never the player with it, and the title bar leaves the film afterwards; it stayed over the picture for good. The settings keep the focus while they are redrawn, and the light around the picture no longer lets the player's window slide off its place.
- The list of keys («?») can be read with every source. In a source's frame it was a black strip without words that pressed the film narrower. It names only the keys that do something now, says «Пропустить титры» for a film, and opens from the settings too. `<`, `>` and `?` work in the Russian layout, and C says whether subtitles are on.
- The player fits a small window. The list of episodes hangs below the picture and shows four or five rows; it was a strip of one row. The picture grows while the settings are open, whose sections were pressed into each other, in low wide windows too. The list of sources stays inside the window.
- The card of a source that does not open stands under the title in a narrow window, where the title and the source covered its text, and says what happened in the small window too.
- One rule decides that a film or an episode is watched to its end, on the film page, Home, Bookmarks, Profile and Downloads. A film left in its credits no longer stands in «Продолжить», one watched again shows its own place instead of 100%, and an episode left in its credits opens the next one from Bookmarks too. A finished film in «Смотрю» says «досмотрено» instead of «не начато». A series in Downloads offers the next copy after a finished episode.
- Search shows its cards as soon as Kinopoisk answers, and adds the genres to them a moment later. On the test stand the first card stands after 0.55 s instead of 1.44 s, a title Kinopoisk does not know is reported after 1.3 s instead of 9.4 s, and with Kinopoisk's suggestions silent the API answers after 2.5 s instead of 15 s. Sources are asked side by side instead of one after another, and each has a time limit, so a search nobody answers ends with «Повторить».
  - The search of the popup finds the same titles in 0.6 s instead of 1.6 s, tells a series from a film and shows Kinopoisk's score. It no longer reads whole films from the database, and found rows stay while the next words are searched.
  - «Рандом» searches 0.3 s after the last letter instead of a full second, and the popup, Random and the admin page no longer spend a request of the daily quota on a title Kinopoisk knows.
- Ratings downloads the fields of a card instead of whole film documents: hundreds of kilobytes for 508 films instead of 10–20 MB twice a day and with every sort by title or year. On the test stand the first card stands after 0.2–0.4 s instead of 0.7 s, and after 0.2 s instead of 0.8 s on a slow network.
  - Cards no longer wait for the scores of Kinopoisk and the names of the raters, and a refresh changes only what differs.
  - «Сначала старые» works. The database has no index for it, so the page showed an error; it now sorts the films itself.
  - A long list is drawn in portions while it is scrolled, and the mark «Рецензия» follows an edit made on the page.
  - Filters, orders and the search answer at once. A list that is here whole is no longer read from the database again: a choice among 508 films takes 14–42 ms and asks for nothing. A year that is not here yet takes 0.3 s and 10 requests instead of 5 s and 84 (test stand). Meanwhile the last cards stay, dimmed; the page used to say «ничего не найдено». The menus list the years and genres of all rated films instead of those loaded so far.
  - The line over the list of Ratings says how many films there are («512 фильмов») instead of how many of them are loaded so far («Показано: 24 из 512»), which read like a limit. With a filter or a search it says how many are found: «Найдено: 8, ищем дальше…» while looking, «Пока найдено: 24» when the rest of the list is not looked through yet, and «Найдено: 37 из 512» at the end.
- Calendar, News, the popup and Profile open with what this browser keeps for the account, before Firebase confirms the sign-in over the network. On a slow network (test stand, 180 ms latency) Calendar and News show their content after 0.15 s instead of 0.55 s and the popup after 0.11 s instead of 1 s. Profile used its copy only while it was younger than a day; now it does at any age, and the fresh data replaces it.
- Profile, achievements, «Сеанс года», the popup and the movie quiz read the fields they draw instead of whole film documents (up to 110 KB each). Measured on the working database, compressed: one page of the popup is 3 KB instead of 171 KB, and the films of a profile with 271 ratings are about 1.2 MB on the first visit instead of about 5 MB. Later visits read none of them. On the test stand «Недавние оценки» stand after 1 s instead of 6 s and the activity after 2 s instead of more than 14 s.
- Pages open faster when the extension has been idle. Every time Chrome woke the background script, it read the whole browser storage, and the opening page waited behind that read. With 15 MB kept, Home shows its cards after 0.2 s instead of 0.5 s, and the popup its list after 0.2 s instead of 0.4 s (test stand).
- Home shows «Продолжить просмотр», «Буду смотреть», your numbers, «Потому что вы оценили» and «Выбор сообщества» in its first frame, from what this browser keeps, and then corrects what differs in the database. On a slow network (test stand, 180 ms latency) the rows stand after 0.2–0.3 s instead of 0.8–0.9 s and the numbers after 0.2–0.3 s instead of 2.1–2.9 s, with 508 rated films too, and nothing on the page jumps.
  - A change made on another page or in another tab appears without a reload, and a part that did not load offers «Повторить» instead of looking empty.
  - A frame that does not load in «Продолжить просмотр» gives way to the poster; the card used to stay black.
- Pages no longer jump while they load: another person's profile, the achievements, News, the Calendar, the catalogue, Box office, Live, Bookmarks and the lobbies of chess and Battleship. The browser's measure of such jumps was 0.05–0.39 on them at different widths and is now below 0.003 (test stand). A part that comes with the data holds its place from the first frame, and cards of the catalogue no longer flash before they fade in.
- The place where you stopped and «С начала» are in the first frame of a film's page, from the copy this browser keeps. They used to wait for the cloud and push the page down by 72px.
- The lobbies of chess and Battleship open at once instead of waiting up to 10 s for the sign-in to be confirmed, and a game against the bot starts meanwhile. A press on an online game waits for the sign-in by itself.
- The achievements open from the profile this browser keeps; without the internet the tab stayed under an endless loader. For the number of bookmarks they ask the database for a count instead of every record.
- Tabs, views and filters of long lists answer at once. Bookmarks and News draw the rows that fit the window first and the rest right after, and touch only what changed. With a processor four times slower (test stand) a filter over 240 stories takes 0.2 s instead of 0.6–1.3 s, and a tab or a view of 279 bookmarks 0.1–0.2 s instead of 0.3–0.5 s.
- Scores of Kinopoisk and IMDb on films this browser does not know yet come one by one, the cards on screen first. Titles were searched in groups of six, and one that Kinopoisk could not find held its group for up to 10 s: on the test stand half of the catalogue's cards had their score after 10 s and now have it after 1–1.4 s.
- Online Salvo no longer loses turns at random. The record of a turn separates a held key from its length with an «x», which is also the number 33 in base 36, so a key held for 33 ticks or a jump to the left made the server refuse the rest of the turn; about every fifth was lost. The rules of the `zalp` Cloud Function have the same correction.
- Online Salvo goes on while its tab is hidden. Browsers draw nothing there, so your turn waited for your return without a word and was lost.
  - The turn begins at once with a sound and «● Ваш ход» in the tab's title, and calls again 25 seconds before its end. A shot fired just before leaving flies to its end and counts, and what the others did meanwhile is caught up with on the return.
  - The timer shows how long the server still waits; it promised 45 seconds with less left. «Ваш ход пропущен» warns that the battle goes on without you after the second one; it blamed the connection.
  - «Сдаться» asks first. The creator of a room is called when somebody comes in.
  - A room whose creator has closed the page passes to the next player after four minutes, and an empty one leaves the list; its guests used to wait for good.
- A challenge to chess or Battleship shows on the games' own pages as well: playing against the computer hid it. A notice leaves when the challenge is taken back or the move was made in another tab.
- Chess: a move leaves for the server while its piece is still flying, and an older position no longer comes back over it. Giving up during the bot's move counted the defeat twice, an answer to a position already taken back could be played, and a move made after the flag fell stayed on the board.
- Security: the secret of the Telegram bot that announces screenings is no longer in the extension. Announcements go through the new admin-only `screeningAnnounce` Cloud Function, which keeps the secret in Secret Manager, and the window names the reason when the bot refuses. The bot's `API_SECRET` on Vercel has to hold the same value as `ANNOUNCE_BOT_SECRET`.
- The admin panel works over all accounts and answers in place.
  - «Одобрить выбранные» works; it called a function that did not exist. A decision about accounts changes the queue, the list and the counters at once and offers «Отменить». A deleted account leaves the requests, the ratings and this browser's copies too.
  - The search and the tabs of «Пользователи», and the search of the page's head, find every account; they saw only the open page of the list. Lists say when they were really read, and «Обновить» no longer reports success after a failure.
  - A report names who sent it, opens its page in this extension or the review it is about, and can be given back with «Вернуть». Loading that failed offers «Повторить» instead of an endless «Загрузка…», and the sections of Firestore and the API keys say so too.
  - «Очистить кэш» of «Оценки» took the ratings of the chosen films out of the table for up to a day.
  - In a narrow window the reports no longer run over the edge, the buttons of a request stand under its name instead of behind a sideways scroll, and «Добавить передачу» is whole.
  - The programme's editor offers no special episodes: no source of a broadcast plays them.
- Battleship asks before a new game against the computer replaces an unfinished one. Chess and Battleship show the same notices as the other pages.
- A mini-game in full screen asks before its round is dropped, over the picture; the question stood behind it and the game looked frozen. The other games of the rail and its links ask the same question instead of dropping the round, and notices are seen in full screen too.
- Your scores come together with the cards on Home, Search and Bookmarks instead of 1–2 s after them, and right after them on Studio. Pages asked for them film by film; now they share the ratings this browser keeps and ask the database only for what changed.
- A rating deleted on another page no longer shows for a moment in «Мои» of the popup.
- The top bar answers the keyboard. «Войти», the radio and the menus reacted to the mouse button going down, so Enter did nothing, and Ctrl+click on a section also moved the current page. The speaker icon is a button, and a failed sign-out says so.
- The radio keeps its volume, and «Включить звук» brings back the sound it had. A station that does not answer is reported instead of «playing» in silence, the radio stops when it is hidden in Settings, and all open pages show the same state. It no longer asks for the name of the song every second while the length of a track is unknown.
- Small controls are easier to hit. Every one answers in about 32px: the radio's volume was 4px tall, the × of a filter 24px, the steps of a year 20px.
- A button whose action takes time shows a spinner and takes no second press: creating and joining a game by its code, the watch room, «Сеанс года».
- Card menus work on every page. On the person page four of the items did nothing, in «Похожие» the statuses did nothing and the heart changed the film of the page instead. On Ratings the collections could be missing. The menu now reads the film's bookmark and your collections as it opens, stands inside narrow windows, and long collection names no longer push the ticks out of view.
- Catalogue: a step in an empty year field starts from this year instead of 1870; genres of films are translated into those of series, so «Сериалы» with «Боевик», «Фантастика» and others is not empty, and genres a section does not have are hidden; the last pages can be reached; films and series with one TMDB number are told apart; «Сбросить» also clears the heading of a seasonal list.
- Box office opens on the previous year while January has no table yet, and a year picked by the viewer is never replaced.
- Search opens ready to type, with the last searches as buttons in the invitation; the page used to flash a loader and come back to the same invitation. While it looks for a title, grey posters stand in the places of the grid.
- Search tells a failed search from an empty one and offers «Повторить». Its filters are counted once.
- The catalogue's country is a list of names, «СССР» among them, instead of a field for a two-letter code.
- An empty «Эфир» says once that nothing is on and when the next show comes, in words and in the viewer's own time instead of «Europe/Moscow». The strip of the programme is hidden while it has nothing to show.
- «Продолжить» of Bookmarks: the line under a card no longer runs over its edge, and a title without a picture shows a film icon instead of an empty field.
- «Обновить данные» of a film keeps the film on screen and replaces it only with a complete answer. It used to report success after a failure and could store a poorer film over the good one.
- News: a running trailer plays on while the feed is redrawn. The keys J, K, O and M work in the Russian layout.
- Random: the drawn film appears without a 300 ms pause, «Смотреть» opens the player at once, and «Назад» from a film shows the same result.
- Lists under a field (search history, the pool and the marathon of Random) close when the focus leaves them, by Escape and by a press elsewhere.
- Calendar: when TMDB does not answer, the saved dates stay with a line about it; the page used to say «Пока ничего не выходит» and store that.
- The Calendar's bell answers at once and stays as it was pressed while the reminders are still loading. It changes its own reminder alone: a press used to write the whole list and could erase reminders set on another computer. One that did not reach the account is sent by the next visit.
- The torrent panel opens with its three choices in their places, and the releases come into them; it used to open as a list and flip. A copy of the film or the episode on this computer stands over them with «Смотреть» and its true size, and used to hide the way to the other releases. The panel changes only what differs: releases were redrawn up to three times a second during a search and the copies every 2.5 s, which lost the press, the focus and the scroll. «Экономно» is offered only when it takes the least space.
- A torrent that waits or fails says so over the picture.
  - «Продолжить» from a place MediaPlayer has not prepared yet shows how much is ready («Готово 05:08 из 08:20») and offers the beginning. It gave up after half a minute without a word.
  - MediaPlayer that falls silent or restarts in the middle of a film no longer ends it: the film plays from what is loaded and goes on from the same second when the service is back. A copy deleted meanwhile is named.
  - A release that cannot be prepared gives the list back with the reason, or leaves a card with «Торрент» and «Попробовать другой источник» instead of a dead black player.
  - One failed check of MediaPlayer no longer turns torrents off on the film page until «Проверить» is pressed in Settings.
  - Another dub says that it is getting ready while the former one plays, and says when it did not open.
- Another release chosen over a playing one leaves the film on until the new one is ready, and the keys work after the change. A start goes on when its panel is closed; the film never began. Escape closes the player at the first press, and an online source chosen from the list closes the releases.
- The player calls an episode by its name: «S1E6 · Шторм» on the card «Следующая серия» and in the tips of the arrows, and its title, list and rating card follow the language of the interface. Special episodes are «Спецвыпуск 3» instead of «S0E3». Dim texts of the player are lighter: 4.7:1 against its dark surfaces instead of 3.7:1.
- Random's marathon: a second film removed while the first removal was still being saved vanished from the screen and stayed in the marathon, and a second «+» was ignored. Rows of the pool, the marathon and its history are links. The stages of a round are words along a line; they looked like buttons, and the status beside the title repeated them.
- The banner «Ваш сеанс года готов» stands in Profile from the first frame. It came half a second later and pushed the page 280px down. «Смотреть» opens the story before the page has loaded too, and a hidden banner can be taken back with «Отменить». The calendar of ratings keeps its exact height while it loads.
- The card «Ваш сеанс года готов» no longer lies over the buttons of every page. It stands in the corner whole once per browser session and folds to a small film frame in the margin as soon as the person goes on with the page. The frame opens under the pointer.
- Taking a film off a list reads the same in every menu and notice: «Убрать из избранного», «Убрать из «Смотрю»». «Из избранного», «Не буду смотреть» and «Больше не смотрю» stood beside each other. The pool of «Случайный» is named after its page instead of «рандомайзер».
- «Что нового» and the trailer window close by the same button as every other window, and the trailer stands in the middle of its frame.
- «Новые реакции» opens at once. «Ещё N» shows the rest in the same card, a row leads to the very rating that got the reaction, and an opened one is read alone while the others wait on the next page. The rating stays in view while the film page fills, and so does any review being read when a section above it folds.
- Films pinned in Profile move at once, and of several quick changes the last one is saved. A chosen frame is saved at once too: it was lost when the page was left within half a second. Settings say when a reset or the switch of an integration failed.
- The film page: «Показать ещё 0» is gone from the cast, reviews are redrawn whole until the server has answered, the marks of «Похожие» and of the film's history follow what is changed on the page.
- The torrent panel, «Вместе», their messages and the failures of MediaPlayer follow the language of the interface; all of them were in Russian only, and MediaPlayer answered with codes or English phrases. The panel's block of technical words («remux», codecs) is gone.
  - «Вместе» names the reason in plain words instead of «Realtime Database» and «синхронизация», and says when the room's source did not open. A member who lost the access to a room is told so; the line «Соединение восстанавливается…» used to stay for good.
  - The list of members is there right after a room is created; it came with the next event.
- «Диагностика плеера» is a table of sources: how often each one opened, failed and gave way, the time to the first picture and the stops. It left out HDRezka and part of the failures. The raw data stand in a fold under it.
- An error of Random's marathon and of joining a broadcast is one plain sentence instead of the service's own words, and a member without a name is «участник» instead of an account's id.
- Client diagnostics arrive again. The database refuses a report of more than three full errors, the extension sent up to ten in one and put a refused one back in front of the rest, so one busy page stopped its diagnostics for good. Reports now hold three errors each, and a refused one is dropped.
- A person page that got no filmography from the provider no longer says «Фильмография недоступна» for a week: such an answer is shown and asked for again on the next visit.
- A person without a photo is the first letter of the name everywhere: the top bar, the popup, cards and reviews, the games, notices and the admin panel. It was the extension's black icon on black. A photo that does not load gives way to the letter too, and the popup shows the photo chosen in the profile instead of Google's.
- A film without a poster, or with one that does not load, shows one drawing of a film strip in every list. It was a stretched blurred clapperboard, an empty frame or nothing.
- Dates, numbers and genres are written one way on every page.
  - A day is «13 декабря 2025», a recent moment «5 мин назад», «вчера» or «3 дня назад», and a review tells its exact day in the tooltip. The pages had «22.12.2026», «1 ч. назад» and other ways, and west of Greenwich a premiere stood a day early.
  - Fractions have a comma in Russian and a dot in English, and a number stands with the right form of its word: «93 результата», «22 оценки», «12,3 тыс. оценок».
  - A genre is named in the language of the interface and in one case. The genre filter of Ratings compares whole names: «драма» used to list melodramas too.
  - Sums of money follow the language too: «$714 123 456» in Russian, "$714,123,456" in English, and roubles stand after the number.
- The film page calls the score of world critics an average of ten and that of Russian critics a share of good reviews. An average of 7.2 was printed as «7.2%».
- The film page is written in both languages and in plain words. Its details, money, seasons, hints and messages were Russian in the English interface. The status is named only while it tells something (a film that is out has none), the age reads «16+, PG-13 в США», the takings name their places («В США и Канаде», «В других странах», «Продажи на дисках»), and the chart of takings explains its lines and writes its days in words. A page that got no answer in 25 s says so instead of «Что-то пошло не так».
- Errors say in plain words what happened and what to do, in both languages: «Кинопоиск не отвечает», «Запросы к Кинопоиску на сегодня закончились. Данные появятся, когда лимит обновится. Попробуйте через 3 ч.» instead of «Лимит Kinopoisk API исчерпан». «Случайный фильм» names a used-up daily limit and offers the pool; it used to blame the connection. The last texts that said «ты» say «вы», and English labels are written like sentences ("Sign in", not "Sign In").
- A narrow window shows what a page is for.
  - Ratings starts with its films: the filters are folded behind one button, the search stays, and the cards stand two in a row with the title on two lines. The year has moved from the title to the line of genres at every width.
  - «Продолжить» in Bookmarks and the kinds of news are one row each that scrolls sideways, the chosen day of the Calendar opens above the list, and the numbers of Profile stand on one line.
  - Tables of Box office put the main sum right after the film. It was a scroll away on a phone, and the names of films were cut.
  - An episode keeps «Оценить» whole, and the chart of takings is drawn at the size it is shown, with round numbers on its scale. Its labels used to be about 5px tall.
- A row of tabs or options fades at the edge that has more beyond it, and opens with the chosen one in view. The letters of a row that fits are as crisp as the rest of the page.
- «Прочитать все» in News stands beside the number of stories it marks instead of a line of its own.
- The English interface no longer shows Russian on film cards, in filters, the popup, Random, Downloads, News, Bookmarks and Profile: the marks of Kinopoisk, tooltips, field hints, the states of a filter, «Наверх» and the names screen readers speak. Films have their English names too wherever one is known: in the catalogue, on studio pages, in Bookmarks, the Calendar, Profile, the popup, Random, Downloads, on the person page and in the rating window. A change of language reloads an open list, a bookmark made in English keeps the Russian name as well, and Ratings sorts by the names it shows.
- A series opens on «Серии» also when its list of seasons comes after the rest of the film. The tab was hidden meanwhile, and the page stayed on «О сериале».
- Elements a page hides are hidden. Some rules gave a `hidden` element its `display` back, and empty rows and buttons stayed visible.
- Hovering the rater row / «+N ещё» on Ratings cards opens the list of all raters again (restored alongside click and keyboard `aria-expanded` toggling, with a hover bridge across the gap and raised stacking for an expanded list).
- The New Year season no longer slows pages down. Falling snow, the northern lights, Santa, fireworks and sparks are drawn by a worker on its own frames, and the page draws only a pile of snow that changed. With a processor four times slower Home scrolls at 53 frames a second instead of 27, and at rest the season takes about 3% of the page's thread instead of half of it. A computer that still misses frames gets half the snow at half the rate. A theme switch recolors the sky without starting it over, the season's scripts load together instead of one after another, and Home alone loads the sign's. Frost measures the page once instead of once per panel. Santa's team fits the sky under the big film: his hat no longer disappears behind it. Snowflakes keep their arms instead of breaking into dots.
- Posters, frames and logos are downloaded in the size of their place. Ratings, Bookmarks, Search, Profile, Random and the film page took the stored file, 140–200 KB from Kinopoisk and over 1 MB for a TMDB original. A card now takes 40–70 KB and a thumbnail less, twice as sharp on a screen of double density. Opening a poster in full still loads the whole picture.
- Pages read in Russian from the first frame. Ratings, Search, Random, Profile, Settings and the popup showed their English texts for up to 0.8 s. Another language is applied before the page's first answer from storage.
- The browser tab keeps the name of the person or the catalogue section it shows. It went back to «Персона» and «Каталог» a moment later. Settings, the games and Profile are named like the other pages («Настройки — Сеанс»).
- «Заставка» and «Титры» of a series stand where they are in the video playing. The public databases time the original release, so a dub with adverts or a studio's logo cut into the picture had both marks tens of seconds early. Their opening is no longer shown or skipped in a video more than 5 seconds longer than the one they timed, and their credits are counted from the end. The player looks itself instead. It reads the end of an episode every 5 seconds for its credits, as it already did for films. It finds the opening because another episode of the season shows it too: small prints of the first minutes of every episode watched are kept and compared, wherever the opening stands in each. The first episode of a season has nothing to compare with. Where the source lets a hidden video read ahead, the marks are there before the viewer is. Alloha refuses that, so there «Пропустить заставку» appears a few seconds into the opening, from the second episode of a season when a database knows how long the opening is. What is found is kept per episode and video length. Films keep their search as it was.
- The hidden video behind previews and credits stops asking a source that has answered «forbidden» three times. On Alloha it repeated the refused request every few seconds for as long as the film played.
- The provider's own player is no longer shown before ours, in any source. From the frame's first paint our loader covers the provider's buttons, menus and «Продолжить просмотр», and our play button replaces the loader if nothing has started after 8 seconds. The cover steps aside for what our player cannot take over: an anti-bot check, a notice without a video, a provider's error and an advert with its own «skip» (`content-scripts/player-cleaner.js`).
- Our player opens with «Ночной звук» on when the film is still paused. A call to a function that does not exist stopped it half-built, which left a bare picture without any controls on Alloha and VidFast. If building the player ever fails again, the browser's own controls stay, and lint now reports unknown names in content scripts.
- A film or episode continues from the place kept in the account. When our player took the provider's video over before its metadata, the older place kept by the provider's site was applied after it and won.
- The next episode on Alloha and on KinoGo's Alloha mirrors starts by itself. The balancer replaces its `<video>` with a new one, and our player kept watching the old one, so it never took over and the episode waited for a press on the provider's button. Measured on three titles in the browser rig: the provider's player was visible for 5 to 8 seconds before and for 0 after, and every next episode played without a press. Tests: `tests/playerProviderCover.test.cjs`, and `cover.spec.cjs` on real sources.
- `npm run test:live:player` no longer writes the test's watch positions to the owner's account. It put the local position back, but the newer cloud copy then replaced it, so a tested series opened on the wrong episode.
- The primary button, fields and chosen filters read clearly in the light theme. The main action is the inverse of the page, field borders have 3:1 contrast, and the fade over a poster stays dark in both themes. The card menu on Ratings was dark text on a black panel in the light theme and is now readable. A danger action is a red outline, and empty or failed lists share one frame with an icon, text and button.
- «Сбросить настройки» no longer sets MediaPlayer to delete films seven days after they were last opened, whatever was chosen there, and leaves the language alone: it switched a Russian page to English.
- «Очистить кэш» removes every copy that can be loaded again. More than half of them stayed: the feed of News, the catalogue, the Calendar, Box office and the scores on cards. Drafts, places in films, reminders and changes on their way to the account are kept.
- Closing the Windows folder dialog without a choice no longer turns a working MediaPlayer into an error, and a press beside the window of an indexer no longer throws away the password typed into it. «Дополнительно» and MediaPlayer are written in both languages.
- Buttons, fields and tabs of Settings and the admin panel have the shared heights, and monospace is left only for IDs, keys and logs. A wrong value gives a field a red frame on every page.
- Side columns and headers that should stay in view while a page scrolls now do so on the film page, News, Calendar, Profile and Settings. `body` clips its sideways overflow instead of being a scroll area of its own. The fonts start loading before the first paint (`ThemeService.js`), so buttons and headings no longer shift by up to 15px when a font arrives.
- Arrow keys on the episode rating scale only move along it, and a rating is saved with Enter or Space; before, every arrow press saved one. Marking an episode keeps the focus on its button and ignores a second press while saving. Opening a card menu from the keyboard puts the focus on its first item.
- Search offers «Просмотрено» in the card menu like Home and the catalogue.
- Catalogue cards name the genres next to the year: the page did not load the genre names. Random's result card follows the interface language; its facts, vote counts, premiere date and buttons were always Russian.
- The headers of Box office and Live keep their right part in the title's row at tablet width. The table view of Bookmarks, the admin ratings table and the News feed settings no longer make a narrow window scroll sideways.
- On a narrow window «Топ недели» on Home lists all five films instead of three. The New Year sign keeps its wide layout on the 1280px column, starts as a one-line strip, and stays open for the season once opened.
- The cat's frame in Achievements no longer jumps 80px away from the photo while it is put on. «Сеанс года» sets Cyrillic headings in its own face; Outfit has no Cyrillic, so they fell back to a system font. The numbers in 2048 and Snake wait for the interface fonts instead of keeping a fallback.
- In Downloads, a download whose MediaPlayer stops answering reads «Состояние неизвестно» instead of its last known state. A finished download not linked to a film says why it cannot be opened from there.
- The grabbing cursors of the Ratings and Random sliders and the wheel follow the extension's own cursor set. The cursor pictures in Settings follow the page theme. In the narrow chess and Battleship layouts the hint under the board reads in the light theme, and «Войти» in Salvo is no longer cut off.
- Fixes after a review of the new design against the approved mocks.
  - Home: opens on its placeholders instead of a full-page spinner, and «Выбор сообщества» keeps its line of numbers at the bottom.
  - Film page:
    - on a narrow window the poster's glow no longer covers «Ваша оценка»;
    - a series without a season list no longer hangs on an endless «Серии» skeleton;
    - folded episode lines say what they hold;
    - screen-reader labels and the season and episode counts follow the interface language.
  - The chosen option of a scrolling row of segments shows its focus ring.
  - Rated:
    - «+N ещё» is a button, so the list of raters opens with a click or the keyboard;
    - the list stays open with its focus when new ratings arrive;
    - scores stay on one line on narrow cards.
  - Search and the catalogue load with poster placeholders, and Search keeps its count when filters hide every result.
  - Mini-games: a game opens as one card in the page column.
  - Salvo's buttons have icons of one size again.
  - Chess and the computer's seat use square icons, leaving circles to people.
  - Studio and Battleship messages are the shared banner.
  - Settings choose the theme, cursor, display mode and radio with the shared option tiles, and their switches have names for screen readers.
  - Popup: «Retry» no longer stays between older and newer ratings.
  - Downloads:
    - the whole tile of a finished film opens it;
    - without MediaPlayer a row keeps only its disabled «Смотреть»;
    - on a phone a row's buttons stay on one line.
  - Profile tabs keep their focus ring inside the row.
  - Shared parts:
    - the sign-in window, date picker, report widget, image viewer and «Back to top» are solid surfaces without blur;
    - titles of empty and error states use the main text colour in the light theme.
- The New Year season fits the new design:
  - in the dark theme the aurora keeps its full light above the page's head and in the margins and is calm under the page column from the first frame, so labels, original titles, hints and the calendar's past days read again on the film page, Settings, Studio, News, Person and Calendar; the profile no longer needs a sheet of its own;
  - falling snow and the New Year fireworks pass under hovered cards, card menus, page dropdowns and floating buttons instead of over them;
  - the Ratings list holds one snow pile instead of one on every row, a frameless card's snow lies on its poster inside the rounded corners and follows the poster's lift, and the snow the logo shakes off falls from under the solid bar;
  - the sign's buttons and gift tag are solid, its small labels are 12px and its title 48px, Home holds the strip's place from the first paint instead of moving the rows down by 78px, and the gaps under the strip and the stacked sign are the page's 32px;
  - under reduced motion scrolling no longer moves the forest, the aurora or the sign;
  - Halloween's lanterns hang from the 56px bar, which keeps its coloured edge without a tint or glow.
- Awards, the Kinopoisk trailer and the Kinopoisk rating read from Kinopoisk's pages load again. Kinopoisk sends a request without its cookies on to Yandex SSO, where the extension's request was blocked by CORS («Access to fetch ... sso.passport.yandex.ru ... blocked», `[AwardsParser] ... Failed to fetch`, `[TrailerParsing] Error fetching trailer`). These requests now carry Kinopoisk's cookies and try once more after a failed first attempt.
- A film's «Титры» chapter no longer starts minutes early or breaks off before the end («Даун Хаус», «Алита: Боевой ангел», «Фантастическая четвёрка: Первые шаги»). The background search took bright film shots for text over a picture and assumed only credits follow the film, so it never saw scenes inside or after them. It now reads the film's last 15% every 15 s, judges stretches of frames instead of single ones, and narrows each edge to 4 s. Text over a picture now needs real lines of lettering, and black frames count as neither film nor credits. Scenes in the middle of or after the credits get their own «Сцена после титров» chapter, and the skip button skips each stretch of credits to the scene after it. Credits found before are dropped from storage (`detected2:` → `detected3:`), so every film is searched again on its next viewing.
- Dragging a row of cards in the New Year season no longer freezes the page («This page isn't responding»), as it did in «Похожие фильмы». The pressed card is scaled down while the drag takes away its hover, and the snow on it was rebuilt for the new width in an endless loop within one frame. Snow piles are now rebuilt only when the card's layout width changes, and a rebuilt pile is not visited again in the same frame. The New Year browser rig checks that a scaled card keeps the page drawing.
- Another source goes on from where the viewer is. Collaps, Ex-FS, KinoGo and VidFast could jump to the place of an earlier viewing, their own or the one kept in their frame, and that place then replaced the current one in «Продолжить». The page now tells a source where to start before its video loads and learns the time every 5 seconds instead of 30, so a change costs the usual 10-second rewind and not up to 40 seconds.
- The rating card of the credits leaves together with the source it came with, and no longer flashes while a source moves to the viewer's place.
- «Похожие» of a series come from Kinopoisk. The address used for a series does not exist there, so its page was never read, and a title without such a page now gives its answer at once instead of after 8 seconds.
- The page no longer moves sideways when its scrollbar appears.
- Pages keep their place while they load: News shows a skeleton until its days are read instead of «Все новости скрыты» for a moment, the folded filters of Ratings are folded in the first frame, and the results heading of Search and the storage card of Downloads no longer push the page down.
- The watch button of a series names the episode by its title instead of a bare «7 серия» under «S3E7», as soon as the title is known.

### Refactor

- HDRezka is gone from the extension. It had already left the source list; now its search, hidden pages, test pilot and network profile are deleted, and the extension no longer asks for access to `hdrezka.co` and `stream.voidboost.one`. An update removes its request rule and saved pages from the browser.
- `settings.js` is 900 lines instead of 2500. `SettingsState.js` keeps the page's own settings without knowing the page, and `MediaPlayerPane.js` owns the MediaPlayer section. The browser tests of Settings run the page's real files.
- `MovieCard.skeletons` draws the waiting cards of the catalogue, Studio and Search, and `i18n.countryName` names a country everywhere.
- One menu for all film cards. `MovieCard` puts only the ⋮ button on a closed card and draws the menu when it opens; `MovieCardActions` owns its statuses, heart and collections on Home, the catalogue, Studio, Search, Ratings, the person page, «Похожие», Bookmarks and the film page, whose own copies are deleted.
- `src/shared/utils/repaint.js` changes only the differences between the old and the new markup; Bookmarks, News and Box office are drawn through it. `src/shared/utils/intl.js` keeps the formatters of dates and numbers instead of making them for every row, and film cards do the same with `MovieCard.intl()`. A closed list of raters on a Ratings card has no boxes any more; they were half of the card's elements.
- `PressService.js` owns the answer to a press and `components.css` the motion of windows, menus and notices; the `:active` transforms and the pages' own animations are gone. The settings of News, the new collection, the sign-in, the picture viewer and the windows of Settings are native dialogs, and the popup's own rating editor gave way to the shared one. `Utils.whilePending()`, `Utils.removeAfterExit()`, `nextPicture()` and `titleSearch.js` replace what pages wrote for themselves.
- `firebaseManager.readFields()`, `queryFields()` and `MovieCacheService.getFilmCards()` read named fields of documents over REST, `FavoriteService.changeCopy()` keeps the copies of the lists, and `FavoriteService.write()` with `RatingService.finishSaves()` ends interrupted writes.
- `RatingService.loadUserRatings()` is the one reader of a person's ratings, with `followScores()` and `getScores()` over it; `MovieCard.showOwnScores()` marks a page's cards, those drawn later included. `FavoriteService.refreshCopy()` decides when the bookmarks are read again. Home lost 570 lines, its separate copies of the lists among them.
- `RatingsCacheService` holds only the popup's kept list (145 lines instead of 791). `RatingService.invalidateRatingsCache()` is the one place that drops what a changed rating makes stale, and the caches of average ratings are gone: the average comes with the film. `MovieCacheService.getLibraryFilms()` replaces `getBatchCachedMovies()`.
- `ErrorDialog.js`, `WatchlistService.js` and `WatchingService.js`, the update page of an earlier version, which nothing opened and any site could reach, the answers `KinopoiskService` printed for every film, the counters of the bar that nothing filled, `MovieCard`'s `watchingProgress` option, the third tier of the TMDB list search and the patch of `navigateToPage` in Settings are removed.
- 35 test files that no script started, three of them out of date, run in `npm test` now (`test:sources`, `test:services`), and `tests/testScripts.test.cjs` fails when a new one is left out.
- The release workflow runs on Node 24, because the tests of Bookmarks and other pages need `navigator.locks`, which Node 22 does not have, and installs Java 21 and the Firebase CLI for the test of the Firestore rules and the packages of `functions/` for the tests of Cloud Functions.
- The browser rig answers Firestore's REST reads from its emulator, and new tests cover the reads, the page states, reviews, «Назад», links, the catalogue, repaints, lists that close by themselves, presses, notices, the filters of Ratings, the radio and the kept place of the player. Its scenarios wait for animations that end, not for those tied to scrolling. Twelve test files outside `npm test` that had fallen behind the pages are brought up to date.
- `TorrentEpisodes.js` reads seasons and episodes from the titles of releases and finds an episode's file, `MediaPlayerService.isSetUp()` is the one rule for «MediaPlayer is set up», and `PlayerLocale.episodeName()` names an episode in the player.
- `ProgressService.isWatchedThrough()` and `isFilmOver()` replace the pages' own rules, `PlaybackController.getSelection()` carries the viewer's current place, and `savedPlace()` with `openTorrentWindow()` of the film page is the one way a linked episode or a torrent starts from it.
- `components.css` holds the parts pages used to draw for themselves:
  - buttons (`.btn`, `.btn-sm`, `.icon-btn`, `.on-media`);
  - `.tabs`, `.segmented`, `.chip`, the `.tag` variants, `.field-box`, `.panel`, `.banner`, `.card-link`;
  - switches, one-value sliders, the section menu of Settings and the admin panel, choice tiles, the 32px sort menu and screen-reader text;
  - the page frame `.page-shell`, `.page-header` and `.section-header`.
  Breakpoints are 1024, 768 and 640px. The pages' own copies are gone. So are frosted glass, gradient buttons, card lifts and 44px controls. The stylesheets of Settings, the admin panel and the popup lost about 3,400 lines, `profile.css` about 1,100, `movie-details.css` about 1,450 and Home's about 500.
- The shared styles no longer carry generic names that set a size on every page (`.movie-info`, `.movie-poster`), or rules for parts that are gone. Removed: the unused animated card variant of `MovieCard.js`, `src/shared/utils/asyncStyles.js` (it only loaded Google Fonts) and the catalogue's private `--catalog-*` colours.
- `MovieCardActions` can read a film's bookmark when its menu opens (`syncOnOpen`), for pages that draw cards without bookmarks. The design contract test now checks:
  - the bundled fonts on every page;
  - solid surfaces;
  - the bar and column widths;
  - no copies of the shared classes in pages;
  - which files may still use `backdrop-filter`.
  New browser specs: `card-menu.spec.cjs` walks the card menu on Home, the catalogue and the studio page. `series-episodes.spec.cjs` walks seasons, marks, the earlier-episodes offer, keyboard rating, ranges and the number field. Browser and contract tests written for the earlier design now match the current pages. The rig's reference screenshots for Home, the film page, the rating dialog, saving a rating and the top bar (guest and with the mascot) are retaken in both themes from the new design.

### Docs

- `docs/design-system.md` has a «Shared component classes» section: markup, variants, what each class replaces, the state text colours and the type, surface and breakpoint rules. Its «Motion» section describes presses, windows, menus and notices. The Ratings page has a rule file of its own. `.agents/rules/visual-design.md` and the page rules follow the new pages.

</details>

<details>
<summary><strong>1.8.2</strong> — «Сеанс года» compares the year with the one before and opens only from 24 December to 31 January; New Year snow stays inside sideways rows</summary>

### Features

- «Сеанс года» compares the year with the one before on its pages: a plate under the figure shows the change in hours («+12% к 2025»), in days of the longest run (or days with ratings), in the year's average score and in the number of countries, and the «Время» page notes the change in ratings in percent instead of the old «на N часов больше». The comparison appears only when the year before has at least 5 ratings.
- The past year's «Сеанс года» is no longer offered all year round: the «Статистика» link shows only from 24 December to 31 January, like the banner, and `?yearReview=open|card` opens the story only then.

### Fixes

- New Year snow on cards in a row that scrolls sideways is now cut at the row's edge on every page, not only on Home: on the film page the cards of «Похожие фильмы» hidden past the row's edge no longer leave their snow hanging in the empty space beside it.

</details>

<details>
<summary><strong>1.8.1</strong> — memory, storage, source and image fixes, a cache manager in Settings, faster page starts and a New Year season ready for 15 December</summary>

### Fixes

- `Navigation` now enforces a single instance per page instead of running duplicate instances on pages that also call `new Navigation()`, and `NewsFeedService.js` is wrapped in an idempotent IIFE with serialized cache-index writes and a shared script-load promise (stopping the `SyntaxError: Identifier 'NEWS_COLLECT_INTERVAL_MS' has already been declared` runtime errors on `person-details` and skipping `NewsFeedService` loading when the nav badge is off).
- `UserService.getUserProfile()` now caches profiles in memory for 60 s and coalesces concurrent Firestore reads, and `Navigation.updateUserDisplay()` reuses the fetched profile for the admin-menu check instead of reading `users/{uid}` twice per load.
- `Navigation` cleans up radio polling and news/auth timers on `pagehide`, and batches `[data-count-to]` DOM scans per animation frame instead of running `querySelectorAll` synchronously on every mutation.
- `offscreen.html` is no longer created eagerly on every page load for `RADIO_GET_STATE`/`RADIO_SET_SOURCE`: `RADIO_STOP` removes the `<audio>` `src` attribute before `load()` so it stops re-buffering `pool.anison.fm`, dynamic Kinopoisk scraper frames are removed on cleanup, the hidden `hdrezka.co` iframe closes after 90 s idle, and `background.js` closes the idle offscreen document once radio, scraper and HDRezka work are all idle (with debounced tab checks).
- `TelemetryService` no longer leaks the extension ID into `target`/`detail` for `chrome-extension://` or relative API paths, distinguishes `company-logo`/`title-logo` image roles, and buffers up to 30 events before auth settles; `BaseParserService` and `PlayerMetrics` now forward `httpStatus`, `movieId`, `detail` and additional player failure reasons (`provider-http-error`, `cdn-forbidden`, `hls-fatal`, etc.) to diagnostics; `AdminDiagnostics` debounces search filtering and batches user lookups.
- Replaced full-storage `chrome.storage.local.get(null)` scans in `ProfileService`, `RatingsCacheService` and `RatingService` with `chrome.storage.local.getKeys()` (with safe fallback), avoiding multi-megabyte heap spikes on profile saves and rating edits.
- Split `ImageCacheService` from one monolithic `profile_cache` key into per-image keys (`profile_cache_img_<uid>_<type>`) with a lightweight metadata index (`profile_cache_img_index`), one-time migration of the legacy key, and byte-counted TTL/LRU eviction without repeated `JSON.stringify` loops.
- Unloaded synchronous `localStorage`: `MovieCacheService` no longer writes `kp_movie_*` blobs to `localStorage` (purging legacy entries once and storing compacted DTOs in LRU-bounded `local_movie_cache_*` / `slim_movie_*`), `AdminRatingsCacheService` moved its caches to `chrome.storage.local` with an in-memory mirror, `RatingsCacheService` and Ratings strip heavy movie arrays from cached snapshots, and `Utils.writeTtlCache()` bounds entries per prefix.
- Added LRU bounds and expiry pruning to `IdMappingService` (preserving manual/verified/user-chosen mappings), `TheNumbersService` (80 cached / 30 tracked films), `KinopoiskPersonHtmlService` (250 poster cache entries), `HomeMovieNavigationService` (500 automatic entries, preserving `userChosen`) and `RatingsRefreshService` (1000 card ratings), plus a one-time `background.js` sweep to remove retired `v1`–`v4` cache keys and trim previously unbounded prefixes.
- Stopped `PlayerAmbientLight` from polling at 2 Hz while the player modal is closed or hidden (waking via `MutationObserver`/`visibilitychange`/`fullscreenchange`), cleared detached iframe references, and wired `pagehide` cleanup; `MovieDetailsPlayerSurface`, `PlaybackController`, `PlayerHost`, `CreditsAndVideos` and `movie-details.js` now properly destroy HLS instances, release `<video>`/`<iframe>` sources (`about:blank`, `removeAttribute('src')` + `load()`) and dispose observers/timers on close and navigation.
- Fixed memory and audio leaks in `PlayerGhostPreview` (reused scratch canvases and bounded in-memory preview `objectURL` cache with `revokeObjectURL` eviction) and `content-scripts/player-cleaner.js` (closed Night Audio `AudioContext` on wrapper teardown/removal, stopped detached subtitle polling, and cleaned broadcast listeners/timers on `pagehide`).
- `admin-live.js` now pauses its 1-second tick when viewing unrelated admin panes (such as `#diagnostics`) or hidden tabs, resets YouTube probe iframes before removal, and unsubscribes Firestore listeners on `pagehide`; `admin.js` unsubscribes `listenToReports`, and `ratings`, `catalog`, `news` and `person-details` disconnect their observers on `pagehide`.
- Hardened video source discovery and parsers: `ParserRegistry.searchAll()` now filters parsers by `supportsMedia()` when `movie`/`mediaType` is provided and deduplicates `fallbackTitle` queries for ID-based or internally alt-name-aware parsers (`AnimeVost`, `DreamCast`, `AniLiberty`, `KpBalancer`, `Kodik`, `TmdbEmbed`), stopping spurious anime/series parser failures on regular films.
- Fixed recurring provider failures in diagnostics: `AnimeVostParser` treats HTTP 404 as a clean miss instead of a search failure, `SeasonvarParser` uses HTTPS and guards non-series media early, `KpBalancerParser`/`BalancerDomains` recover proactively from failed hosts and probe fallback `.ws` domains when all candidates are marked failed, `KodikParser`/`TmdbEmbedParser` expand supported media types, `OfficialYouTubeParser` uses `fetchWithTimeout()`, and parsers attach `err.status` for accurate telemetry.
- Stabilized player mounting and «Смотреть» responsiveness: `PlayerSources.populateSourceSelector()` reconciles `.source-btn` and `.hdrezka-access-actions` in-place instead of clearing `innerHTML` mid-click; `startProgressiveSourceDiscovery()` respects `WatchSourcePolicy.orderProviders()` and passes filtered parsers; `PlaybackController` and all playback adapters check `isRequestCurrent()`, return the real mounted DOM element instead of boolean `true`, avoid wiping newer players on stale unmount, and reuse cached parser searches; `handleWatchClick()` opens the player modal immediately (or restores a minimized player first) without blocking silently on cloud progress lookups.
- Added hybrid TMDB image resilience and loading optimizations: `TMDBService` now requests right-sized assets (`w500` posters, `w1280` backdrops, `w185` person photos) instead of 4K `original` by default; `MediaAggregatorService` preserves `posterFallbackUrl`/`backdropFallbackUrl`; `Utils` + `TelemetryService` recover failed `<img>` elements in capture phase (ephemeral `*.svc.cdn.yandex.net` → `avatars.mds.yandex.net`, explicit Kinopoisk `data-fallback-src` first, then a lazy session-gated fallback to the new `tmdbImageProxy` Cloud Function in `functions/tmdbImageProxy.js` with 7-day immutable caching and strict path allowlisting); `MovieCard` always emits `decoding="async"`, `search` and `ratings` enable `lazyPoster` below the fold, and all empty `<img src="">` placeholders were removed across extension pages.
- Improved Settings UX and added a safe «Хранилище и кэш» manager in Settings → Дополнительно: displays live `chrome.storage.local` and `localStorage` usage and safely clears only cache prefixes without touching settings, auth, bookmarks, ratings, collections, progress or manual ID mappings.
- Eliminated Settings layout-shift and reliability issues: reserved stable status line heights and first-paint MediaPlayer panel hints, deep-reverted nested state and `NewsSettingsPane` drafts on unsaved-dialog cancel, scoped Integrations `window.focus` refresh to the active pane, and rendered local `NewsSettingsPane` settings immediately without waiting 5 s for Firebase Auth.
- New Year season, before its first run: a page left open at midnight now switches the season on or off by itself (and the sign's copy changes with the day), and the bar's logo follows the season instead of staying the one drawn at first paint, so a page opened before 15 December or with the decor turned on later no longer shows the Halloween pumpkin. Reduced motion now also stops the sign's neon title and the flip countdown. A slow machine's lighter snow keeps half of every depth (it used to keep only the far dots, and a resize brought the full load back). A tree canvas without a size waits instead of throwing on every frame, and a failing season piece is dropped from the loop rather than stopping the snow. The gifts work from the keyboard: Escape closes the card, a gift opened with Enter or Space hands the focus to its card, and each gift has its own label. A season script that fails to load is tried again, the frost no longer rescans after it stops, the aurora worker ends when no aurora is left, snow lands on cards beyond the first 400, and the snow loop no longer forces layout between its reads and writes.
- Removed page startup waterfalls: `search.js` handles `?movieId=`/`?type=` redirects before `waitForAuthReady()`, `ratings.js` and `bookmarks.js` parallelize collection and initial data fetches, `catalog.js` initializes `this.tmdbService` for rating enrichment, and `profile.html` defers 33 non-render-critical `<head>` scripts.

</details>

<details>
<summary><strong>1.8.0</strong> — updates through the shared Extension Hub client: a new Updates section and popup banner; needs Extension Hub 2.1.0, which an older hub installs by itself first</summary>

### Features

- The Updates section of Settings shows what Extension Hub reports: whether the hub is
  installed and answers, whether it serves this copy of the extension, whether the
  extension folder is connected in it and loaded by Chrome, and why an update waits (the
  radio or a video is playing, an extension page does not answer). «Скачать Extension Hub»
  appears only when the hub is missing, refuses this copy or is too old to update itself.
  When a new version is already on disk, «Проверить и установить последнюю версию» becomes
  «Перезапустить расширение».
- The Extension Hub and MediaPlayer cards show the installed and the available version,
  download progress, a failed update with its code and «Сбросить ошибку». MediaPlayer can
  be installed or repaired from its card («Установить», «Восстановить установку»). The hub
  card lost its own automatic-update switch: the hub updates itself while automatic updates
  are on.
- A manual update held back only by playback or a silent page asks whether to interrupt it
  and then goes ahead; one held back while the extension is starting is never forced.
- The popup banner follows the same state: install, restart, «Повторить» after a failure,
  and «Скачать Extension Hub» when a release waits for a hub. Closing it hides that version
  for a day without turning automatic updates off.
- «Скачать журнал обновлений» saves the client's journal as
  `MovieList-update-log-<time>.json`.

### Changes

- The service worker updates through the shared Extension Hub client (`hub/hub-client.js`
  2.1.0, protocol v2) instead of `UpdateService.js`, which is removed. It starts first in
  `background.js`, before anything else can fail. `src/shared/services/HubUpdates.js` gives it
  what only MovieList knows: the busy reasons (the offscreen radio, extension pages through
  `UPDATE_QUERY_PLAYBACK`, a page silent for 1.5 s; ordinary tabs are never asked), closing
  the extension's pages before the hub moves the folder, and the media player port.
- On the first start after 1.7.0, an automatic update that was turned off for the extension
  or for MediaPlayer stays off, and `extension_update_state_v2`, `extension_update_settings_v1`,
  `update_diagnostic_*` and the alarms `checkUpdates`, `checkUpdatesSafeRetry` and
  `checkUpdateOperation` are removed. Nothing updates before that migration has run.
- Only the archive the release workflow publishes updates itself. With
  `MOVIELIST_HUB_CHANNEL=release` `package-release` writes `release` into the packaged
  `src/shared/config/hubChannel.js`, refuses to package a tag without it and checks
  `dist/hub/hub-client.js` byte for byte against `hub/`. Development and local builds only
  read the hub's state.
- The extension entry of `update.json` and `components.json` needs Extension Hub 2.1.0
  (`minUpdaterVersion`). The `updater` and `mediaPlayerSuite` entries keep 1.1.4, so an older
  hub first updates itself through the `updater` entry and then takes 1.8.0 at its next
  check. Hub 2.1.0 writes the activation proof for an update 1.7.0 applies over protocol v1,
  and 1.8.0 confirms it over v2.
- What a state says is decided in one module, `src/shared/services/HubUpdateView.js`, used by
  the settings pane (`src/pages/settings/UpdatesPane.js`), the popup banner and the Extension
  Hub prompt. A command's reply older than the stored state no longer overwrites it.

### Tests

- `npm run test:hub-updates` replaces `test:update-service`: `tests/hubUpdates.test.cjs` (client
  options per channel, the migration, busy reasons, page closing, the port, worker and page
  wiring), `tests/hubUpdateView.test.mjs` (every state, command result and text in both
  languages) and `tests/hubPrompt.test.mjs` on the client's state. The old `updateService*`
  tests are removed.
- `tests/componentUpdatesSettingsBrowser.test.cjs` checks the Updates pane in Chromium in both
  themes at 1280 and 375 px, and loads the real client with `HubUpdates.js` in an unpacked
  extension: it writes its state without a hub and keeps two settings changed at once from
  two pages. The settings fixture stubs `Utils.showToast`, which a save calls.

### Docs

- `.agents/rules/windows-updater-hub.md`, `docs/UPDATER_RELEASE.md` and `README.md` describe the
  shared client, the release channel, the per-entry floors and the new tests.

</details>

<details>
<summary><strong>1.7.0</strong> — a new Home with the film of the week and «Популярное» from live charts, drag to scroll everywhere, every rank frame in the picker, and Extension Hub</summary>

### Features

- Home has a new layout. The page starts with one film of the week's top: its backdrop,
  ratings, a short overview, «Смотреть», «Буду смотреть» and «Подробнее». A «Топ недели» list
  beside it switches between the top five and replaces the ten-poster slider.
- «Продолжить просмотр» shows wide frames with the film's picture when the browser already has
  it, and a progress bar where the length is known.
- The four category rows are now one «Популярное» shelf with tabs. Rows scroll sideways
  instead of wrapping into grids, with both Kinopoisk and IMDb ratings on the posters.
  «Продолжить просмотр» and «Буду смотреть» show up to 14 films instead of 6.
- «Топ недели» and the «Популярное» tabs show what people are watching now instead of one
  TMDB list each. Every tab merges several charts: views over 90 days from the Ex-FS online
  cinema (films, series, cartoons), anime airing now by Shikimori list members and AniList
  activity, and TMDB's trending day and week. A title several charts agree on leads, older
  titles lose weight, and catalogue lists only fill the places left. «Топ недели» is the head
  of the same charts, films and series together, and no longer takes its films out of
  «Фильмы»; talk and reality shows and the evergreen tail of TMDB's trending list are left
  out of «Сериалы» and «Мультфильмы». A chart that does not answer is skipped (its last copy
  serves for three days) and Home is then ranked from TMDB alone. No new permission or API
  key; the cache is `home_discovery_cache_v16`. A refresh with no remembered title lookups
  took about 4.6 s instead of 2.4 s in a local Node measurement; lookups are kept for two weeks.
- «Сейчас в кино» and «Выбор сообщества» are compact lists side by side at the bottom. The
  four statistic boxes became one line with a link to the profile.
- A new user with no lists gets a short strip about what Home becomes, with a link to the
  catalogue.
- «Буду смотреть» on the Home hero moves an existing bookmark into the list without touching
  its notes or heart, and a second press gives it back its old status.
- Every scroll container on every extension page (poster rows, lists, modal bodies, tab
  strips) can be dragged with the mouse, sideways or up and down. A throw carries on in one
  smooth native scroll, a hand that rested before letting go stops where it is, and a row
  with snapping eases onto the nearest card instead of jumping to it. A plain click still
  opens what is under it, the click that ends a drag does not, and a drag with Shift, Ctrl
  or Alt held still selects text.
- The frame picker in «Достижения» now pages through all seven rank frames, not only the
  ones already earned. A rank not reached yet is shown grey with the points it still needs
  («Рамка: Зритель — откроется через 280 очков») and cannot be chosen.
- MovieList Hub is now Extension Hub, a separate program that also serves other extensions.
  The install prompt, the Updates settings and the README link to `ExtensionHubSetup.exe` in
  the hub's own releases and use the new name. Releases list the new hub as the updater
  component, so an installed MovieList Hub 1.2.x replaces itself with it;
  `MovieListSetup.exe` stays in every release as the same program under its former name.

### Fixes

- In the New Year season snow also lies on Home's panels: «Топ недели», «Сейчас в кино»,
  «Выбор сообщества» and the invitation strips; it lay only on the hero and posters.
- The New Year season fits the new Home. Santa's sleigh flies whole again in the band under
  the hero instead of being cut off by its edge, and the tree's star on the wide sign no
  longer covers the corner of «Топ недели». Posters in Home's rows stay without a frame (the
  season painted a dark or white slab under each), snow on a poster half hidden by a row's
  edge is cut with it instead of sticking out to the window's edge, the hero's loading
  placeholder gets no frost, and Santa moves with the page when it is scrolled during his
  pass instead of showing behind headings and between posters. Home outside the season is
  unchanged.
- The hero's «Буду смотреть» shows the signed-in user's list: it stays «В списке» after a
  reload or a language change, follows a change made on another page, and resets on
  sign-out instead of passing its state to the next account. A press now acts on the
  bookmark as it is: a film already in the list is not written again, and taking out a
  bookmark that carries a note or a heart asks first instead of deleting it on the second
  press.
- The hero's «Смотреть» opens the film's lookup page when the Kinopoisk search did not
  finish or could not choose between same-name films, as a click on the card does, instead
  of saying the film was not found; «Буду смотреть» then says the search failed.
- A failed load of Home's selections shows its message and «Повторить» on every
  «Популярное» tab, not only «Фильмы», and hides the hero instead of leaving an empty
  «Топ недели» heading.
- The loading placeholder of «Продолжить просмотр» is a row of 16:9 frames like the row
  itself; it was twice as tall and dropped the page by about 300px when the cards arrived.
- «Назад» from a film page returns Home to the same «Популярное» tab, hero film and scroll
  position.
- The focus ring of a «Популярное» tab is drawn whole; its top and bottom were cut off.
- Home's first screen on a cold load no longer waits for the anime lists: the hero and the
  «Фильмы», «Сериалы» and «Мультфильмы» tabs are drawn as soon as their own lists and the
  views chart answer, «Аниме» keeps its placeholder until it is ranked, and what is already
  on screen does not move. If the rest fails, only «Аниме» shows «Повторить».
- «Продолжить просмотр» loads 780px frames for its ~330px cards instead of the film page's
  1280px or original ones.
- The English interface names genres on the hero and in «Топ недели»; the line was empty
  there.
- The hero no longer keeps a blurred poster and no description after an update: a card
  saved without them is drawn again when the refreshed list brings them.
- The hero's «Буду смотреть» waits for the saved session instead of showing the sign-in
  window when pressed right after the page opens, stores the film's genres and description
  in a new bookmark, and, when Kinopoisk gave no single match, its message has «Открыть
  фильм», which leads to the page that asks which of the same-name films is meant.
- Under the hero (windows up to 1100px wide) «Топ недели» is one row that scrolls sideways;
  it left the fifth film alone on a second line. Its note reads «по просмотрам и трендам»
  instead of «в мире, TMDB», which was no longer true.
- A Home row rests at its start instead of 2px in, so the first card's focus ring is whole;
  in the light theme the posters of Home's frameless rows no longer fade into white at the
  bottom; a «Популярное» tab starts loading its posters when pointed at, so they are there
  when it opens.
- Removed from Home: the unused «В закладках» count and its text, grid column rules that no
  row used, and a wrapper inside the «Аниме» tab; the activity line is a labelled group
  instead of a paragraph with a label screen readers ignored.
- The browser rig's `home-to-rating` check passes again: its picture of the rating dialog
  was older than the film page behind the dialog, and Home's pictures follow the row and
  note changes above. A cold load in two steps and the «Открыть фильм» message have their
  own rig checks.

### Refactor

- The update hub is no longer built in this repository. `native-host/` (the updater, the Hub
  window and their tests) is removed; the program is Extension Hub from
  `F1x-hub/ExtensionHub`, shared with Binder. A release downloads `ExtensionHubSetup.exe` of
  the version in the signed `hub/hub.lock.json`, checks its size and SHA-256 against the lock
  and against the signed `hub.json` of that hub release, runs its component probe and
  publishes the same bytes as `MovieListSetup.exe`, the asset name installed hubs look for.
  The `updater` version in `components.json` comes from the lock; the feed addresses, the
  asset names and the 1.1.4 `minUpdaterVersion` floor are unchanged, and the extension still
  speaks protocol v1.
- `hub/` holds the pinned hub key, the lock, its signature and the hub client
  (`hub-client.js`, `hub-client.d.ts`; nothing loads it yet), byte for byte the files of the
  latest hub release. `npm run hub:sync` writes them only when the signature and the hashes
  agree; `npm run hub:check` fails on a stale or edited lock, an extra file in `hub/`, or a
  hub source in the repository. It runs on every push and pull request and first in the
  release workflow, and a scheduled workflow opens the sync pull request after a hub release.
- The release public key moved from `Program.cs` to `scripts/release-keys/movielist-1.pem`,
  the key the hub pins for MovieList. `generate-update-signing-key.js` now refuses to replace
  an existing key.
- The native-host assertions left `tests/updateService.test.js` and
  `tests/updaterSetupContract.test.js`: what the hub answers to this extension is tested in
  the hub repository (`contracts/movielist-v1`). `updaterSetupContract` now covers the
  metadata scripts, the release key and the packaging; `npm run test:hub` covers the lock,
  the sync, the check and the hub download with a fake network and a generated key.

### Docs

- `docs/UPDATER_RELEASE.md`, `README.md` and `.agents/rules/windows-updater-hub.md` describe
  Extension Hub, the one version rule for `hub/`, how a release takes the hub and why the
  release key is not regenerated.
- The changelog moved out of `README.md` into `CHANGELOG.md` with every entry unchanged, and
  the release-notes script reads it there. `README.md` is now about 30 KB instead of 490 KB.
- The subsystem reference `.agents/rules/agent.md` (167 KB) is split by subsystem into 29
  files beside it, none above 18 KB. `agent.md` keeps the project layout, the cross-cutting
  rules and a table of those files, so a session reads the table and the files it needs
  instead of the whole reference. The entries themselves are unchanged.
- `node scripts/outline.cjs <file>` (`npm run outline -- <file>`) prints the outline of a
  large JavaScript or CSS file with line ranges: functions, classes and their members with
  nesting, and the sections of a stylesheet; `--grep` narrows it to a name or selector.
  `npm run test:outline` covers it and runs with `npm test`.

</details>

<details>
<summary><strong>1.6.1</strong> — reworked achievements with cinema rank frames, «Сеанс года» on every page, a redesigned film page, a physics Random wheel and client diagnostics</summary>

### Features

- Achievements frame picker: a «Без рамки» choice between Kitty's frame and the first rank's,
  shown as a crossed-out empty slot. It is stored as `rankFrameLevel: 0` (allowed by the
  Firestore rules), hides the frame around the profile photo and in the navbar, and stays
  chosen when the rank grows.

- Automatic client diagnostics (`TelemetryService.js`) and the admin «Диагностика» section
  (`AdminDiagnostics.js`): extension pages, the popup, and the background service worker
  automatically collect, deduplicate, and batch image loading failures, video source failures
  (hooked via `PlayerMetrics`), TMDB/Kinopoisk API errors, and uncaught JS runtime errors into
  Firestore `clientDiagnostics` with `userId` and `movieId`, enforcing strict per-event schema
  validation (up to 10 events per batch) and admin-only read/delete rules in
  `rules/firestore.rules`. Also expanded `SourceHealthReport.js` and its Firestore rules to
  cover `aniliberty`, `dreamcast`, `animevost`, `vidlink`, and `vidfast`. Deployed.
- Profile rank frames are redrawn as one cinema frame that grows with the rank, in place of
  the seven metal rings: a marquee ring with bulbs around the photo, a tub of popcorn on its
  upper right and a ticket with the rank's name below («НОВИЧОК» … «ЛЕГЕНДА», in the
  interface language). The first rank is the plain one, and each next keeps what the rank
  below has and adds its own: II running bulbs with their light, a soda cup and a second
  ticket; III a strip of film down the left side; IV the reel it winds onto and the first
  gold; V a gold band and projector light behind the ring; VI gold all through, laurels and
  five stars; VII a crown on the ring, rubies, a sunburst, a golden tub and a golden ticket
  on a velvet ribbon. The navbar's small frame is drawn for its 26 px rather than scaled
  down, so every rank-up shows there too: a plain ring, bulbs and light, film, a gold reel,
  a gold band, rays with laurels and a star, a crown. The parts move a little (a kernel hops
  out of the tub, the reel turns, a glint crosses the gold) and stand still under reduced
  motion. The motion runs off the page's main thread, on displays at 125, 150 or 175 % too,
  and the moving parts stay as sharp as still ones. The navbar's frame stands still but for
  a glint on the gold ring of the last two ranks: every twelve seconds it leaves the reel,
  passes behind the crown and the tub and dies out on the ring's right side; it runs off the
  page's main thread and not at all under reduced motion. The frames live in `RankFrameArt.js`; the metal ring frames are removed
  from `AchievementBadge.js`.
- Year in review («Сеанс года») rebuilt for the whole screen and offered on every page. From
  24 December to 31 January a card in the bottom-left corner of every extension page except
  the profile and admin (a frame of film in the theme's reversed colours with the year, «Ваш
  сеанс года готов» and «Смотреть») invites signed-in users whose year has a review (at least
  5 ratings) until they open the story; the cross hides it, and the profile banner, until next
  year. A click on the card or on the account menu's «Итоги YYYY» opens the story on the page
  the user is on, with no trip to the profile. A year that is ready at once starts straight from
  the dark with the 3–2–1 leader; one that takes a while brings the leader's empty frame up
  first and starts counting as its hand closes a turn, so nothing is swapped in sight, and the
  countdown never runs before the stage can be seen. Nothing is read from Firestore before the click (the card's own check
  is at most 5 rating documents, kept per account in `chrome.storage.local`), and a second
  opening on the same page reads nothing. The story takes the whole window instead of a
  phone-format column, and all fifteen pages are recomposed for it: the year cut out of a wall
  of the user's posters after a 3–2–1 leader; the hours over a strip of film by month; the
  calendar of the year across the stage; the genre as a giant word with a trail of repeats;
  the actor's portrait as a framed picture beside a giant name; the guess with three large posters
  and the verdict in place of the question; the user's score against the room's in two giant
  numerals over the room's histogram; the temper as a signed numeral over a scale; the film of
  the year on a strip of film over its blurred poster; countries as a ranked wall of names;
  the closest friend as a percentage over a strip of shared films; the marathon podium at full
  height; the viewer type; credits in two columns ending on «Конец»; and the share card beside
  its controls (the year, the viewer type, a fan of the best-rated posters around the film of
  the year, that film's title, three figures and «Сеанс · оценки фильмов с друзьями»). Under
  768px wide each page folds into one column.
- Movie Details lower part redesigned: one «Видео и кадры» block (`media-block.css`) replaces
  the trailer card by the hero buttons, the videos grid and the frames row — tabs «Трейлеры» /
  «Кадры», the main trailer large with the other videos beside it, a frames mosaic with «+N все
  кадры», and a lightbox over every frame; franchise and Kinopoisk relations merge into one
  «… — вся история» row by year with «Сейчас», «Скоро» and «Смотрел · N» badges and a
  «Вы посмотрели X из Y вышедших» line; «Похожие» shows the Kinopoisk rating and the user's own
  mark («Ваша N», «В планах») with a remembered «Скрыть просмотренные» switch; skeletons match
  their cards, failed sections keep a «Повторить» line and sparse ones collapse smoothly; the
  order is description → media → history → «Похожие» → reviews. The block now gathers more:
  TMDB videos in Russian, English and without a language (before, most films got one Russian
  trailer), Kinopoisk's own YouTube trailers, up to 60 Kinopoisk stills instead of 10 and TMDB
  backdrops without lettering; cached movies are rebuilt once to pick these up.
- Movie Details hero actions take at most two rows instead of a stack of four equal buttons:
  «Скачать» is a square joined to «Смотреть» that names the best quality («4K», «1080p»; the
  full «Скачать в 4K» is its tooltip), the admin «Анонсировать» is an icon square beside
  «Оценить», and «Продолжить» shows how far the title got as a thin line along its bottom.
- Android TV (`android-tv/`) sources parity with extension v1.6.0: added native direct-stream
  providers **KinoGo** (`kinogo.film` → Cinemar/Vibix 1080p adaptive HLS for films and series with
  multi-dub and subtitles), **Veoveo** by Kinopoisk ID (`player.shortener2.link` native 1080p
  multi-audio HLS played directly in ExoPlayer without ads, with label-aware audio track matching),
  **AniLiberty** (official API v1, 1080p/720p/480p HLS + franchise season lookup + opening/ending
  timings), direct **Kodik** by Kinopoisk ID (`v1.kod-api.com/get-player` with automatic token
  refresh and multi-dub switching), **Dream Cast** (`dreamerscast.com` adaptive HLS), and
  **AnimeVost** (`api.animevost.org` 720p/480p HTTPS MP4); upgraded Collaps `BalancerDomains` with
  12 h failed-domain tracking and `.ws` recovery probing; aligned provider ranking per title kind
  (film / series / anime) with `WatchSourcePolicy.ORDER` in both Details and the player; retired
  Rutube from active TV sources.
- Android TV (`android-tv/`) player upgrades: added opening/recap/credits skip (`SkipSegmentsService`
  across AniLiberty, AniSkip v2, TheIntroDB and IntroDB + `SkipPolicy` with button/auto intro
  modes, 8 s credits countdown, chapter cuts and chapter label on the timeline), in-process Media3
  **Night audio** («Ночной звук») PCM dynamics compressor (`NightAudioProcessor`), background
  next-episode pre-warming in the final 2.5 minutes, playback speed selector (`0.5×`–`2×`),
  expanded stuck-stall failover in `StallWatch`, next-episode and restart controls, scrollable
  season tabs in the episodes drawer, resume hint banner, and «watched through» hero advancement
  on Details.
- Random page wheel (`src/pages/random/RandomWheelCanvas.js`, `RandomWheelAudio.js`, `random.js`,
  `random.css`): rebuilt the Pool and Marathon roulette on a HiDPI Canvas 2D renderer with
  offscreen disc caching (sized from layout `clientWidth` + `ResizeObserver` so suspense zoom
  never rebuilds the poster disc mid-spin), upper-third-framed radial posters (with upright
  fallback titles when a poster is missing), proportional sector widths for weighted Pool items
  (daily Pool weight bonus raised to `+5%` per day, leaving Marathon equal-weighted), a machined
  Obsidian-Zinc bezel with physical boundary pegs, geometric peg-contact + spring-damped faceted
  pointer physics, synthesized Web Audio peg clicks tied to wheel volume (unlocked on first hand
  grab), `crypto.getRandomValues()` selection, hover sector preview (with Pool `%` chance),
  click/drag-to-flick (bidirectional, release-velocity gated, and enabled on re-spin) and `Space`
  spin controls, 120Hz rigid-body rotational physics (20% calmer fast opening, 30% readable
  middle, and 50% extended slow ant-crawl finale with C1-smooth pending/120Hz peg-resistance
  handoff and degree-based (1°–3°) near-edge cliffhanger stops across both narrow and wide
  sectors so the winner stays unpredictable to the last peg),
  clean finale tension cues
  (subtle micro-zoom, pulsed contender ticker, deeper weighted final peg ticks), enlarged `640px`
  single-column modal with a single-row
  header, live duration badge, quick duration presets (`3s`/`6s`/`15s`/`30s`), live locale
  synchronization, gesture hint, smooth modal entrance, smooth animated winner spotlight (cleared
  cleanly on re-spin), compact-viewport hub sizing, and a poster/metadata winner card (hiding
  `КП 0.0` for unrated entries in the Pool list as well).

- Achievements: «Десятка» tops out at 50 tens instead of 100 (tiers `[1, 5, 10, 25, 50]`,
  tiers already held are kept), and «Чемпион марафона» (`champion`) counts the finished
  marathon rounds whose best-liked film one brought, when someone else scored it too (the
  rule of the year review's marathon slide; a round still running does not count).
- A «Мини-игры» achievement category: «Игрок» (games played), «Победитель» (games won),
  «Всё перепробовал» (different games played) and «Мастер на все руки» (games mastered:
  level 10 in Tetris, 50 apples in Snake, a win in the rest). Every game reports a
  finished game once through `src/shared/games/gameResults.js`, one `FieldValue.increment`
  write to `users/{uid}.gameStats`; online chess, Battleship and Salvo count only an end
  seen live in the page. An arcade run lost within 15 seconds is not counted as played.
- Yearly achievements: «Итоги года 2026» (open that year's «Сеанс года» between
  24 December and 31 January; the notice comes on the story's last page or when it closes,
  shown inside the story while it is open), «Хэллоуин 2026» and «Кино под ёлкой 2026» are
  earned anew every year as `<series>_<year>` (`YEARLY_SERIES` in the catalog). The page
  lists the years earned plus the one that runs now or opens next; a missed year is not
  listed. An old single `halloween` entry moves to its year on the owner's next recompute
  (the old field is deleted), and other profiles read it as that year meanwhile. Seasonal
  points stay out of the rank maximum.
- Firestore rules: `gameStats` on the user document must hold only `played`, `won` and
  `feats` maps of at most 16 games, and the achievements map may hold 128 entries instead
  of 64, room for the yearly ones. Deployed.
- Achievement ranks have fixed point thresholds instead of shares of the catalog total:
  100, 400, 1,000, 1,800, 3,000, 4,500 and 6,200 points (rank VII is about 65% of today's
  9,535). Points go on past the last threshold, so a new achievement never lowers a rank and
  later frame levels can be added on top. Tiers were retuned to match: «Ни дня без кино»
  3/7/14/30/60 days (was up to 365), «Путешественник» up to 40 countries, «Мир актёров»
  100–5,000 actors, «Голос сообщества» up to 250 reactions, «Щедрый на эмоции» up to 250,
  «Чемпион марафона» 1/3/5/10, «Всё перепробовал» and «Мастер на все руки» top out at 8 games
  («Залп» needs a live team). Tiers already held are kept. By the balance model an active
  viewer (about a rating a day) reaches rank VII in about three years, a three-a-day viewer
  in about one.
- New achievements get noticed. A rating, bookmark, collection change or game result marks
  the profile for a recompute: the profile recomputes at once, and any other extension page
  recomputes in the background a few seconds after the last change (at most every 3 minutes,
  30 minutes after a failure) and shows one toast «Новое достижение: «…»» with «Открыть».
  Achievements stay in the profile: the account menu has no item of its own for them.
- Achievements tab: an intro says what points, ranks and frames are; earned tiers carry
  «Новое» for a week; shares read «Есть у N% зрителей», «Редкое» at 10% and below, «Пока
  только у вас»; a running season is marked «Идёт до …», one to come reads «Откроется …»;
  secret achievements show one «?» medal with a hint and their season, so nobody misses a
  Halloween for a year; every filter has its own empty text; a failed recompute keeps the
  saved tiers with «Повторить». The tier dialog is a native modal `<dialog>`: focus stays
  inside and returns to the card, the arrow keys step through tiers. The rank card fits its
  own width (container query), and the profile showcase shows the name on up to two lines with
  «Ступень N из M» below it.
- Achievement badges show progress through each achievement: its first tier is always the
  plain bronze medal and its last tier always the full parade (rays, wings, crown), whatever
  the tier count; tiers I and II differ in shape (round vs eight-sided medal), the ribbon
  shows the real tier in a 12 px numeral, and one-off achievements wear a numberless rosette.
  `renderBadge` gains `secret` (one shared «?» medal that reveals neither art nor name) and
  `label: false` (blank ribbon for small sizes); `renderAvatarFrame` gains `compact` (no rays
  or wings), used by the navigation avatar.
- Cursors: open and closed hand cursors (`--cursor-grab`, `--cursor-grabbing`) in both cursor
  variants and themes, used by the cat den, the profile's favourites reordering, the admin live
  planner and the Rubik's cube; the design contract rejects new bare `grab`/`grabbing` cursors.
- Admin «Использование Firestore» has a «Доли достижений» card that rebuilds
  `achievementStats/global` from every profile through the new admin-only
  `rebuildAchievementStats` function. Deployed.

### Fixes

- Movie details poster error handling: when a TMDB poster fails to load, the page now falls back
  to Kinopoisk poster URLs (updating the poster glow in sync) before showing the placeholder; when
  all poster sources fail, `.movie-detail-poster-container > .movie-poster-placeholder` stays
  contained to the `250×375px` poster slot instead of overlaying the ratings, watch actions, and
  trailer below it.
- The account menu's «Итоги YYYY» has an icon of the same 20px as the other items instead of
  the clapper's 40px placeholder size, which made the row twice as tall.
- Year in review: a failed load ends in a toast with nothing left open instead of a dead click;
  ← → and Space work right after the story opens; the genre page no longer draws outlined
  letters with seams and round dots; the credits stay on screen as long as their list needs
  (they always took 23 s) and stand as one sheet under reduced motion; the decades band has a
  label for screen readers; hours with four or more digits shrink to fit; the Russian line on
  the friend page no longer needs the name in another case («совпадение вкусов: …»); and the
  story links its own Outfit font, so its numerals look the same on pages that do not load it.
- Year in review in a real browser window, which is about 2:1 and lower than the 16:9 the
  pages were first checked at: the viewer type page no longer runs under the foot of the
  window (its fan of posters is sized by the height and the column it is given); the actor's
  portrait is a framed picture kept near the photo's own size instead of a 360px photo
  stretched over the stage and running off its foot, and it, the main poster of the film page
  and the large avatars of the friend and marathon pages ask TMDB or Google for a larger copy
  when the address allows; the peak month of the hours strip is a bar inside its frame, not a
  frame filled edge to edge; the hours line reads as one sentence («637 часов — это 26 суток
  без сна»); the calendar keeps to the text column and the strip of shared films to the foot
  margin; a small decade keeps its caption in a narrow window. The share card is recomposed:
  no empty band, the posters stand as a fan inside the margins with the film of the year in
  the middle, the user's photo is drawn in the saved picture when it can be read, three
  figures stand in one row, and the card is signed with the product's name instead of «Movie
  Rating Extension»; the saved 1080×1920 picture and the card on the page are set by the same
  measures.
- Random Marathon wheel no longer spoils the rolled movie in the background while spinning: live
  Firestore snapshot updates are deferred while `rollAnimRunning` is active and flushed once the
  wheel modal closes, and the spinning backdrop deepens to keep focus on the wheel.
- Movie Details lower sections: frame tiles load Kinopoisk's `previewUrl` (TMDB `/original/`
  backdrops at `w780`) while the lightbox still opens the originals, so frames no longer download
  multi-megabyte images for small tiles; the related rows share one `md-rail` layout (one card
  width, gap, section heading and hover lift, prev/next buttons on every scrollable row, room so
  the hover lift and focus ring are no longer clipped), the duplicate dead frames CSS is gone, and
  posters and thumbnails fade in over a neutral background instead of popping in. Deferred
  «Похожие» posters start loading earlier and, like every `MovieCard` poster, no longer show the
  stretched app icon before the real image. Clicking a still opens that still: the lightbox
  used to read an older list and could open the TMDB backdrop with its poster art instead.
  The «Трейлеры» and «Кадры» tabs now take the same height, so switching them no longer moves
  the page; the stills mosaic grows to the trailers' height. The trailers tab lists every
  video instead of the first five: the column beside the main trailer is headed «Все видео N»
  and scrolls within the trailer's height (before, a tab counting 20 showed 6 with no way to
  reach the rest).
- Image lightbox (shared by Movie Details, Random and Admin): every picture now sits in one
  16:9 stage of a fixed size over a blurred copy of itself instead of resizing per picture.
  A click on the stage's left or right half pages back or forward and never closes, so quick
  clicks in one spot no longer close the viewer when the next picture is smaller; only the
  dimmed area outside the stage, the close button and Esc close it.
- Achievement texts match what is counted, and the counting matches its texts: «Ценитель»
  and «Знаток классики» count films and series (`tv-show` is a series now, also in the
  profile statistics); «Мультоман» leaves anime out; «Часы в кино» leaves series out;
  «Куратор» counts collections of three films or more and «Архивариус» different films across
  them; «Рецензент» counts ratings with an opinion or a review; «Голос сообщества» and «Щедрый
  на эмоции» count other people's reactions only; «Ни дня без кино» counts re-ratings too;
  «Весь спектр» needs 50 ratings. Renamed: «Ценитель», «Мультоман», «Архивариус»,
  «Кинопрокатчик», «Игрок», «Старожил» (English: «Every single day», «Cheerleader»).
- An achievement recompute is one Firestore transaction over the freshly read user document,
  so a tab opened long ago no longer overwrites tiers earned elsewhere, and only one recompute
  per user runs at a time (no doubled toasts). The profile reuses the films its statistics
  already loaded, counts with `count()` aggregation, and a failed chunk of cached films no
  longer fails the whole recompute.
- Reactions to your own review are refused by the Firestore rules, the reaction service and
  the review card, which now shows only other people's reaction counts on your own review; an
  older reaction to your own review can still be removed. Deployed.
- A rating's `createdAt` is now the server time of its first save and cannot be changed later,
  so streaks, «Сова» and seasonal achievements cannot be back-dated. Deployed.
- «Есть у N%» counts only approved users and catalog achievements, with each tier capped at that
  achievement's own tier count, so forged entries no longer inflate the shares or grow
  `achievementStats/global`. Deployed.
- Cat den: a click or tap on the cat pets it the way Enter and Space do (same pause, hurried
  presses startle it), so the last step works with a mouse, a touch screen and a screen reader;
  the hint and the scene's description say how. Hand speed is measured over a 28 ms window, so a
  1000 Hz mouse on the narrow scene no longer startles the cat on every slow stroke, and a flick
  right after a pause no longer counts as a stroke.
- Cat den: closing returns focus to whatever opened it, or to the trail's card or silhouette if
  that was redrawn; the scene is a focusable button from the start (Enter or Space skips the
  story) and takes focus when petting begins; every opening has its own state, ids and timers,
  all cleared on close; a step is marked as seen only after its story played or was skipped;
  skipping at the start of the reveal no longer shows the right ear without its bow. The save
  timeout counts from the write itself, a save that answers late still brings the reveal, and an
  open den plays a newly found step instead of leaving it to a toast.
- Cat trail: «Boxes», «Короб», every case of «коробка» and «коробочка», and 📦 count as a box;
  «miau», «mew», «мяв» and «м-я-у» count as a meow; the step-1 hint says the meow review can be
  deleted.
- Locked badges in the light theme are faded instead of dark blobs, the hover lift only plays
  with a mouse and motion allowed, and the «Знаток классики» scene no longer emits a
  negative-width rectangle (a console error on tier IV and up).

- Profile statistics («Киномарафоны») now falls back to the cached movie poster and Kinopoisk poster by ID (with `<img>` error failover) when a marathon item has no saved `poster`, and `functions/randomMarathon.js` now accepts `*.svc.cdn.yandex.net/get-kinopoisk-image/` poster URLs in step with `PosterUrl`. Deployed.
- In-player credits rating prompt (`.player-rating-prompt` in windowed mode and `.player-rating-inline` in fullscreen) now gives immediate visual feedback when submitting a score: highlights the chosen rating, shows a spinner on the clicked button and next to «Сохраняем…», locks duplicate clicks, keeps the prompt open until the save settles, and reports save failures back to the fullscreen overlay.
- Faster player fail-over and Allplay single-point-of-failure mitigation: `player-cleaner.js` now detects HTTP `5xx` gateway errors (`500`/`502`/`503`/`504`/`520`–`526`) and static `404`/`410`/`422` stubs inside provider frames (leaving Cloudflare/DDoS challenges and mounted players untouched) and fails over within ~1 s via `provider-http-error` instead of waiting for the 15 s no-playback timer; `BaseParserService` tracks recently-failed embed hosts per session (fed by Alloha `5xx` responses and in-frame `provider-http-error`/`cdn-forbidden`) so `renderPlayer` and `KinogoParser` skip downed Allplay hosts and automatically switch KinoGo to an independent mirror (`kinogo.film` → `cinemar.cc`), while fixing `KinogoParser.extractKinogoDirectSources` dropping `.online/` (`allarknow.online`) embeds.

### Refactor

- Year in review split into a stage (`YearReviewStory.js`), a scene kit with the contract
  every scene follows (`year-review/kit.js`) and one module and one stylesheet per page
  (`year-review/scenes/<key>.js`, `src/shared/styles/year-review/<key>.css`); the stage links
  its own stylesheets, so it no longer depends on the profile page's CSS. Every entry point
  goes through `openYearReview({ opener, atCard })` (`YearReviewLauncher.js`); the profile and
  the launcher share one loader of ratings, movie documents and titles (`RatedLibrary.js`) and
  one implementation of the audience parts (`YearReviewExtras.js`).
- Badge and rank-frame metalwork draws same-fill shapes as one path: about 25% fewer SVG nodes
  on the achievements tab and 80% fewer per rank frame.
- Cat den: split into `StrokeMeter.js`, `CatDenClock.js`, `CatDenFx.js`, `CatDenReward.js` and
  `catMath.js`, with one state object per opening; scene, box and floor geometry is exported from
  `CatDenArt.js`.

### Docs

- `docs/TASKS.md` reviewed on 2026-12-08: a new «Achievements» section keeps a list of achievement ideas for the newer features (the «Десятка», marathon, mini-game and yearly items planned there are done); entries already done (the passing player audit test, the Collection redirect, the removed `?sourceUrl=` view) are gone, and the narrow film-page tab row is marked as probably fixed.
- The early pro-player materials from the `claude/elegant-galileo-ltuk2k` cloud branch are archived in master: the first agent execution plan (v5, superseded by v6) and the E1 prototype evidence, patch, DNR test extension and lab under `docs/aegis/work/2026-10-15-pro-player-and-sources/`, listed in `docs/aegis/INDEX.md`. The later revision of the plan in master is kept.

</details>

<details>
<summary><strong>1.6.0</strong> — «Сеанс года», rebuilt Bookmarks, Calendar and «Новости», six new sources, Night audio and a week of «Эфир»</summary>

### Features

- Cursor variant «Китти» in Settings → «Курсор»: a pixel-art kitten with a heart as the arrow
  and a hand over a sakura blossom over clickable things, with a text bar in their colours.
  It keeps its colours in both themes and follows the size slider.
- Live broadcast («Эфир») programme & startup improvements: added 7-day past («Прошлая неделя») and 7-day forward («На неделю вперёд») programme views grouped by day with 7-day schedule retention in `CinemaChannelService.sweepFinished`, dynamic intermission headings based on remaining time (<30 min / 30 min–2 h / 2–6 h / 6+ h), 45-second pre-warming of the next scheduled movie/series before the countdown hits 00:00 plus faster cached broadcast startup in `movie-details.js`, persisted viewer source and voiceover choices in «Эфир» (including broadcast series), and fixed the standby-to-broadcast transition at 00:00 so it never jumps to the next intermission instead of starting the show.
- Player «Тишина» playback experience: added background next-episode pre-warming in the final 2.5 minutes (for both native HLS providers Kodik/AnimeGo and iframe providers via `handleProgressUpdate`) and a Web Audio API **Night audio** («Ночной звук») compressor toggle in the settings menu to level loud peaks and lift dialogue on extension-hosted `<video>` streams and HLS (`blob:`) provider frames (Alloha, Ex-FS, KinoGo, Collaps, VidLink, VidFast).
- New playback sources: **AniLiberty** (official AniLiberty API v1 for anime with franchise season resolution and 1080p/720p/480p HLS), **Dream Cast** (`dreamerscast.com` adaptive 1080p/720p HLS anime), **AnimeVost** (`api.animevost.org` direct 720p/480p HTTPS MP4 anime), direct **Kodik** by Kinopoisk ID (`v1.kod-api.com/get-player` with per-season queries, automatic public-token refresh, in-place dub/quality/episode switching, and iframe fallback), and original-audio + Russian-subtitles 1080p/4K TMDB embeds **VidLink** and **VidFast** (`vidfast.vc` + mirror domains) wrapped in the extension's own «Тишина» player (`player-cleaner.js`) with progress tracking, isolated `border-box` menu layout, capture-phase screen click-to-play, native `VTTCue` subtitle hydration, and Night audio; retired **Veoveo**, **Rutube**, and **HDRezka** from active playback sources.
- New Year decoration: hoarfrost grows in from the left and right edges of the page's panels,
  found automatically on every page. Each panel gets its own frost, fitted to its size: which
  sides, how many patches, their shape, size and place along the edge, picked from nine
  pre-rendered patches per side and tinted for the dark and the light theme. The choice
  follows the panel's place on the page, so the same panel looks the same on every visit.
  It lies under the text, keeps the panel's own gradient and appears only during the season.
- Year in review («Сеанс года») on your own profile: a full-screen story of up to 15 pages
  (hours with hours a week, the average film and a month-by-month chart, rhythm, genre, actor and director, a guess about the title
  you and other viewers disagreed on most, your score against theirs, film of the year,
  countries, marathon, viewer type with the posters that earned it, closing credits; no page
  ends in a blank half) that ends in a card saved as a 1080×1920 PNG or copied as an image.
  It opens from a banner on «Обзор» and an account-menu item from 24 December to 31 January,
  and from «Статистика» all year for the last finished year. Scores are compared only with the
  extension's own viewers. The hours percentile and «ваш человек в зале» come from
  `yearReviews/{year}`, written by the new scheduled Cloud Function `buildYearReviewAudience`
  (approved viewers only; a viewer reads only their own match), so the client never downloads
  other users' data.
- «Новости» rebuilt for reading and for exact filtering. The page is one column: search and
  «Настроить» in the head, then the sections «Всё / Фильмы / Сериалы / Аниме» and «Моё» as tabs
  with counts, the kinds of news as one row of chips, and the feed. Cards are opaque, headlines
  18px and teasers 15px, «Новое» is a small mark in the source line, the language is named only
  when it is not the interface's, and the picture stands to the right of the text (above it on a
  phone). The left column of sources and the «Вид» popover are gone: everything saved lives in
  one panel.
- «Новости»: an opened item is a reading sheet. The article is one 680px column of 17px text in
  the full text colour (it used to be the grey of secondary text), with the article's own
  subheadings, quotes and lists; the first paragraph is set as a lead. Its bar (outlet,
  «Перевести», the site, the menu, «Свернуть») stays under the navigation while a long article
  scrolls. The item closes the way it opens: by a press anywhere on it except links and
  controls, by «Свернуть» at the top or the bottom, or by Esc, and the page returns to the card
  when it was closed from the middle of the text. Selecting text does not close it.
- «Новости»: «Чьё кино» — «Любое», «Зарубежное» or «Россия и СНГ». It now works on news without
  a linked title too, by the text and the outlet (the words «российский фильм/сериал»,
  Минкультуры, Фонд кино, «прокатное удостоверение», Russian studios, channels and streaming
  services, Russian names), so with «Зарубежное» a Russian-language outlet keeps only its news
  about foreign films. English-language stories are never guessed as Russian, and a linked
  title with known countries still decides first. The feed's quiet line counts what this hides.
- «Новости» settings cut from eight blocks to four plus «Дополнительно»: «Что показывать»
  (sections, «Чьё кино», the language of outlets as «Все / Русский / Английский»), «Не
  показывать» (kinds of news, blogs, promo, and words or names to hide), «Издания» (folded by
  language) and «Чтение» (text size, pictures, translation, spoilers). The item menu gained «Не
  показывать про «…»», which adds the title's names to the words to hide; the notices after
  hiding say where to undo it.
- Bookmarks rebuilt. «Продолжить» opens the last four titles in «Смотрю» on the right
  episode (the next one after a finished episode, 1×01 when nothing was played), with «N новых
  серий» from the calendar. The sidebar became status tabs with counts plus a «Коллекции» tab with
  search and sorting; the page shows the five recently changed collections and «ещё N». Cards show
  status, heart, score and progress without a menu, have quick actions on hover and «⋯» for the
  keyboard, and «В коллекцию» is a searchable list with checkboxes. Also: Фильмы/Сериалы chips, a
  list view, cards loaded 48 at a time, search by Russian and original title, «Что посмотреть?»
  (a random title from «Буду смотреть»), bulk actions, and screens for an empty list and a guest.
- «Избранное» is a heart on top of a status (`isFavorite`) instead of a status of its own, so a
  favourite stays «Просмотрено». Old favourites move once to «Просмотрено» with the heart.
- A saved rating marks the film «Просмотрено» when it had no bookmark or was in «Буду смотреть»;
  «Смотрю» stays, removing a rating keeps the bookmark, and the toast offers «Отменить». Rated films
  without a bookmark move once by the same rule. Both one-time moves are recorded in the account
  (`users/{uid}/settings/migrations`), so another computer does not repeat them.
- Calendar rebuilt: «Лента» and «Месяц» views, Серии/Фильмы and «Только «Смотрю»» filters, «Эта
  неделя» in seven columns, «Вышло, пока вас не было» (episodes of the last 60 days after your
  position, opened on that episode), a whole season released at once shown as one row, labels for
  season premieres and finales and for cinema or digital film releases, «Дата пока неизвестна»,
  and visible progress while titles load. The hidden news section is gone.
- Calendar reminders: the bell next to a release saves it in the account; a daily check at 09:00
  shows a Chrome notification on the release day and opens the title.
- A film page link with `autoplay=true&season=S&episode=E` starts that episode, resuming only an
  unfinished position on the same episode.

### Fixes

- Movie page console and the extension's error list no longer fill with hundreds of
  "Executing inline event handler violates the following Content Security Policy" lines: the
  KinoGo, Ex-FS and Seasonvar parsers drop `onclick=`-style attributes from provider pages
  before `DOMParser` reads them (`BaseParserService.parseHtmlDocument`). Those handlers never
  ran; Chrome only reported them, burying real errors.
- Rating a title on a page without `RatingsCacheService.js` (the movie page, search, catalog,
  «Кинозал» and others) now clears the popup's ratings cache instead of failing with
  "RatingsCacheService class not found", so the popup no longer shows the old score for up to
  24 hours; review edits there clear it too.
- KinoGo: the dead `kinogo.gg` mirror, which redirects to `kinogo.fm` (blocked by CORS) or
  answers 403, is replaced with `kinogo.fm` in the mirror list, host permissions and the embed
  referer rule.
- The update-signing private key and the Firebase service-account key moved out of the
  repository root to `../MovieListExstension-secrets/`: Chrome loads the unpacked extension from
  the root, so both files were shipped inside it. The key generator and the admin scripts now use
  that folder.
- «Кинозал» episode list: seasons sit on their own row under the series' name, in one line that
  scrolls sideways (arrow buttons at an end with more seasons, the mouse wheel too) with fading
  edges and the chosen season centred, instead of wrapping into ragged rows beside a truncated
  title. Long seasons keep their ranges and the search by number in one dark row that stays above
  the list; both appear only from 125 episodes (a short last range joins the one before, so 101
  episodes are one list, not «1–100» and «101–101»), and a 35-episode season no longer shows «№».
- Episode frames, lengths and dates in that list now appear for every season of titles that TMDB
  numbers on from earlier seasons (One Piece), not only for the first; a failed season load is
  asked again on the next opening instead of never.
- Night audio («Ночной звук») audio loss on autoplay: never attach `AudioContext.createMediaElementSource` while `AudioContext` is `suspended` (cross-origin iframe autoplay without a user gesture previously detached `<video>` audio into a suspended context, causing permanent silence regardless of volume changes); defer attachment until `AudioContext` is `running` or a user gesture occurs, and require a known CORS-safe `blob:` / same-origin / `crossOrigin` stream.
- Live broadcast («Эфир») player stability: fixed viewer controls staying hidden in fullscreen when Chrome fires `mouseleave`/skips `mouseenter` on fullscreen entry (`resetInactivityTimer` now sets `isHovering = true` on `mousemove`/`pointermove`/`pointerdown`/`fullscreenchange`, plus relay `live-stage` fullscreen pointer wake), enabled admin click-on-picture play/pause with proper broadcast intent while keeping viewers locked, preserved `centerPlayBtn` flex centering after role switches in `applyBroadcastChrome`, excluded Alloha's `.rmp-ad-vast-video-player` ad element from `watchBroadcastVideo` sync loops, hid Night audio on YouTube stand-in streams (`blob:youtube/`), detected VidLink's `"We Couldn't Find This Content"` page for immediate failover, and guarded `movie-details.js` `BROADCAST_STATE` forwarding against top-level self-echo.

- Home: a failed read no longer leaves «0 оценок» and an empty «Выбор сообщества» for
  the whole cache lifetime; a failed or empty answer is not stored, and the last good
  copy is shown instead.
- Speed, New Year season: the aurora is now painted in a worker
  (`src/shared/seasonal/newyear/aurora.js`, on a canvas handed over with
  `transferControlToOffscreen`) instead of on the page's own thread, where it recomputed
  92,000 pixels 24 times a second on every page; the picture is the same. With the decor
  on, an idle Search page in Chromium with a GPU keeps the page's thread busy for 499 ms
  out of 5 s instead of 829 ms (script 167 ms instead of 463 ms); without a GPU the film
  page, Search and «Новости» went from about 1,600 ms to 900–1,000 ms. Home changed less
  (4,069 → 3,593 ms with a GPU, inside the spread between runs): there the time goes to
  the snow, the tree and the sign. If the worker cannot start, the page paints the aurora
  itself as before. Measured in the e2e rig; not measured in the owner's Chrome.
- Speed, built extension: `npm run build` now bundles the deferred scripts of the film
  page, Search, the catalogue, «Оценки», the person and studio pages, «Новости», the
  calendar, the box office, games, downloads and the broadcast, not only Home's. The film
  page asks for 34 scripts instead of 160 and is ready in 301 ms instead of 446 ms;
  Search 79 instead of 111 ms, «Новости» 248 instead of 301 ms, «Оценки» 624 instead of
  697 ms (median of nine warm loads of `dist/` in the rig, local emulators, no network
  delay). A bundle is now split wherever an earlier file mentions a name that a later file
  declares: in one script such a `typeof X` throws instead of answering `'undefined'`,
  which is what had broken the film page in a bundle. Home's two bundles become five by
  the same rule and its load time is unchanged (199 ms). The unpacked extension in the
  repository root is not bundled, so it loads as before.
- New Year frost keeps clear of a panel's text, pictures and controls: it reaches only into the
  empty margin by the edge, and a side whose content runs to the edge stays clear. «Новости»
  cards, whose whole width is text, get no frost at all.
- «Новости»: the text, video and picture of an article now reach the feed even when its RSS has
  none. The collector reads the article's page for its text (THR, Variety, Deadline, IndieWire,
  Screen Rant, /Film, ANN, Anime Corner, Kinonews, «Мир фантастики», Cinemaplex, Shikimori),
  without share buttons, galleries, captions or embedded posts; for its YouTube player (or the
  outlet's own video file, as on «Мир фантастики» and Кино-Театр.ру); and for its cover picture.
  Opening an item also reads the article from the outlet's page in the browser and shows it when
  it is longer than the stored text: the browser now knows the article element of eighteen
  outlets (TheWrap, Collider, Den of Geek, IGN, MyAnimeList and Film.ru joined) and reads any
  other allowed outlet, such as DTF, by a general rule (the element that holds most of the
  page's paragraphs), so far fewer items open as a headline alone. While the page loads the item
  says so; an outlet that gives programs nothing (Кино-Театр.ру asks for a captcha, Crunchyroll
  draws its pages by script, KG-Portal refuses) says that plainly and offers «Читать на сайте».
  Russian outlets time out from the collector's server, and
  Shikimori's RSS cuts texts short with «…». The opened item shows the whole article with the
  note «Текст статьи с сайта …», the video plays in place, captioned «Трейлер» or «Видео», the
  picture keeps its own proportions instead of being cropped to 16:9 (a poster stops at 70% of
  the window), and outlets whose RSS sent no picture now show one. The manifest allows these
  outlets' sites for that (nineteen hosts). An
  item whose feed sends only a headline says so instead of promising a teaser, and the button
  opens the outlet's site, not «YouTube», for articles with a video. News of the last 48 hours is
  filled in over the next runs, 40 pages a run.
- Home no longer crashes with «Ой, не удалось открыть страницу» (out of memory) when the New Year
  tree is built on a page that has no width yet: its film garland used to loop forever.
- An extension update that arrives while MediaPlayer or the update helper is being updated no
  longer fails with «Ошибка обновления» (`UPDATE_BLOCKED`). Settings and the popup say «Сейчас
  обновляется медиаплеер. Расширение обновится до версии N сразу после него», the extension checks
  again every minute and installs by itself once the component is done; before, it waited for a
  manual «Проверить обновления». A status read during the wait no longer turns it into the
  «succeeded» of the previous update.
- «Прокат» → «Сейчас в прокате»: the weekend chart's total was US and Canada only, so a film
  read as $231 M while it had taken $422 M worldwide. The column is now «Всего в США», and a new
  «Всего в мире» column shows the worldwide total from The Numbers' worldwide table for the
  film's release year (this and last year's films). A film outside that table's top 100 (or an
  older one) gets the total from its own The Numbers page, one page at a time, cached for 12
  hours; a film released only in North America counts its domestic total. A dash with a hint is
  left only when that page fails too.
- Calendar dates no longer move a day earlier in time zones west of Greenwich.
- Posters that Kinopoisk serves from its Yandex CDN (`*.svc.cdn.yandex.net/get-kinopoisk-image/`) are no longer dropped as unknown addresses, so they show in Bookmarks, Random and compact film cards.
- Episodes you rated count as watched: «Вышло, пока вас не было» in the Calendar, the new-episode counts and «Продолжить» in Bookmarks now start after the last rated episode, and the Calendar also takes the player position saved on other devices.
- Film credits found by the player: credits over the last shot (white text over a street in
  «Молчание ягнят», over mountains in «Олдбой») are now recognised; before, only credits on a dark
  plain background were, so such films got no «Титры» chapter. Dark scenes with a colour of their
  own (the basement in «Молчание ягнят») are no longer taken for credits, which had put «Титры» 13
  minutes before the end. Frames are read at 128×72, the playing search lets one second without a
  line pass, and the background search checks a frame without text again 5 s later. Credits the
  older search had kept are dropped and found again.
- Admin → reports: every field of a report is escaped, its picture is shown only from an `https`
  address and its page is linked only when it is a page; deleting a report removes a Storage
  file only at `reports/<id>/photo.<ext>`. A report is written by any visitor, and before this a
  crafted one could put markup into the panel or make «Удалить» remove another file with the
  admin's rights. The approvals table escapes the applicant's name and photo address too.
- Film page: year, countries, genres, the Russian premiere with its distributor, collection names
  in the card menu and season names in the episode picker are escaped, so a `<`, `&` or `"` in
  them no longer breaks the markup.
- Film page comments: when a newer snapshot arrived while user profiles were loading, the older
  list was painted over it and fresh comments vanished until the next change.
- An episode's «просмотрено» mark is no longer lost when the end of the episode and a trailing
  position update were saved within one write.
- The radio keeps playing in the side panel or popup when an ordinary tab is closed: only tabs
  counted as open extension pages before.
- Service worker: the daily box-office refresh no longer restarts its 24 hours on every browser
  start (a browser restarted daily never reached it), and the hourly sign-in check is also set
  after an install or update. A failed storage read no longer leaves a page waiting forever for
  its ID token; only extension pages may send a screening announcement.
- Bookmarks: scores and calendar data loaded for one account are dropped if the account changed
  meanwhile. Awards: a ceremony page that failed to load is asked for again instead of staying
  empty until reload. A provider page that opens `new WebSocket(new URL(…))` works again.
- Cloud Functions (not live until deployed): `tmdbProxy` and `kinopoiskProxy` answer 503/502
  instead of leaving the request without a response when the key registry or the upstream body
  fails; `watchRoomsStaging` and `cleanupUnratedMovies` answer 401/403 for a bad token instead
  of 500. Telegram bot: an announcement with a relative poster address is sent as text instead
  of not being sent.
- Windows updater and Hub: an update no longer fails as `EXECUTION_FAILED` after the host was
  killed while holding the update lock; a feed that stalls after its headers no longer leaves
  the Hub answering `HUB_BUSY` until restart.

### Refactor

- Removed code nothing used: about 1,900 lines of service and component methods (the legacy
  `records` collection, old rating, user, watchlist and collection helpers, the disabled page
  router with its stylesheet, loaded by six pages), about 400 lines of CSS rules with no markup,
  71 unused exports in `functions/` and an unused copy routine in the updater. The 3D games'
  WebGL check, rounded-square shape and seeded random source now live once in
  `src/shared/games/renderSupport.js`. Nothing a user sees changes.

### Docs

- Add a clickable mock-up of the year in review, «Сеанс года»,
  `docs/mockups/year-in-review.html`: a profile banner that opens it and a fifteen-page story
  on real TMDB posters whose pages alternate the two poles (time, rhythm, genre, people, a
  guess, you against the room, your temper, film of the year, countries, the closest friend,
  marathons, viewer type, credits) and ends with a card to save as a picture. «The room» is
  the extension's own viewers: a title's average without you comes from its `ratingsSum` and
  `ratingsCount`. The feature in this release was built from it. Served over HTTP
  from the repository root.

</details>

<details>
<summary><strong>1.5.15</strong> — MediaPlayer Suite 0.1.9: downloads for later, disk space and days kept</summary>

### Features

- MediaPlayer Suite 0.1.9 ships with this release and turns on what 1.5.14 prepared for it: «Скачать
  на потом» starts a download directly instead of opening and closing a playback session, the
  Downloads page shows «свободно N ГБ» and the whole disk in its storage bar, and finished films
  say «хранится ещё N дней», counted from their last opening. Checked by MediaPlayer's tests,
  typecheck, lint and its bundle and installer builds; the update itself on an installed Suite
  was not checked before release.

</details>

<details>
<summary><strong>1.5.14</strong> — the «Кинозал» player, skipping openings and credits, rating at the credits, torrents and downloads redesigned, «Новости», «Прокат», a new navigation bar and 3D games</summary>

### Features

- New player controls («Тишина»), the same in the extension's own player and inside provider
  frames: no floating card; a shade at the bottom with a full-width bar over one row of plain
  buttons, and all of it fades while the film plays. The bar of a series episode is cut into
  chapters (opening, recap, episode, credits) and the time names the one playing. Volume opens
  a slider with its percentage beside the button; the wheel and ↑/↓ change it by 5%. Settings
  are one panel: sections with their current value on the left, choices on the right, no
  nested menus. The skip button stays on screen when the rest fades. A «Серии» button and new
  keys N (next episode), S (skip the opening) and E (episodes) join the old ones, and letter
  keys work in the Russian layout. Subtitles moved from the row into the settings panel and C.
  The skip button's «×» shows only beside «Следующая серия», as intended.
  The settings button and its sections use the mockup's drawings, added to the icon set
  (TUNE, QUALITY, MICROPHONE, SPEED, AMBIENT, and SIGNAL for the coming source section).
  Sources that find a video by its title alone (Rutube) no longer get another episode's
  opening and chapters: a database without the episode's length matched any video there.
  Brought closer to the mockup: the time shows the current position bright and names the part
  («заставка», «до титров 21:10», «титры»); the bar sits closer to the row and thickens on
  hover; the skip button stands in the row (icon SKIP_INTRO) instead of over the bar; settings
  mark the chosen value with a check on the left over a glass panel; provider frames no longer
  swap their own font into the time and the menu. The ▶ in the middle of a paused picture takes the new look: light
  glass like «Вместе» and the skip button, without the dark frame and shadow. The whole player now uses the mockup's fonts,
  bundled with the extension (Inter for text, Onest for the title; the rest of the extension
  stays on Outfit). Settings gained «Источник»: the title's sources with a check on the current
  one, switching the same way as the source pill. «Выкл» and «1×» replace «Откл» and «1x».
  Each source there and in the pill's list shows «до 1080p» and a signal of 0–4 bars: the
  quality the source reports (Rutube's playlist) or showed before for this title, and a signal
  from this title's search (found, how fast, failures) plus the week's source metrics. A
  «Запомнить выбор для этого сериала» switch under the settings stops or resumes keeping the
  title's dub and quality. Sources now tell their quality before playing where the source
  itself says so (Alloha's player page, HDRezka's streams, Rutube's playlist; Collaps mirrors
  and Veoveo only after a first showing), the signal sets them apart by search speed, that
  check, known quality, past showings and the week's metrics, and the pill reads «Alloha ·
  2160p».
- Films know their end credits: the bar splits into «фильм / титры» and the time says «до
  титров 1:17:00». The start comes from TheIntroDB when it has the film (trying `tmdb_id` and
  falling back to `imdb_id` on a miss); otherwise the player locates credits automatically in the
  film's last 15% once playback settles (via a one-shot background binary search on the preview
  decoder plus live playback confirmation, recognizing both sparse and dense multi-column
  monochrome scrolling credits) and caches the boundary per title and video length. Where a
  source's picture cannot be read, nothing is guessed. Hovering over the timeline in both series
  and films now labels the hovered chapter above the timestamp («Заставка» / «Опенинг»,
  «Пересказ», «Серия» / «Фильм», «Титры» / «Эндинг»).
- Rate a film or series episode directly inside the player when credits begin (or near the end
  when no credits boundary is known, and after seeking straight into film credits), without
  leaving playback: films show an «Оценить произведение» card (1–10 quick rating plus a button to
  open the full review dialog over the player) and series show an «Оценить серию» card connected
  to the per-episode rating service. The card adapts to fullscreen with an inline bar, lifts above
  the auto-next countdown so the two never overlap, closes on Escape before the player modal, and
  stays hidden for guests, broadcasts, unreleased episodes and already-rated items.
- The player window is now «Кинозал»: the dialog is the picture itself, with no header or source
  bar above it. The title, the episode switch («‹ Сезон 3, серия 2 ›», which opens the episode
  list) and the source pill («Collaps ▾», with the torrent and the page's dub choice in its list)
  sit at the picture's top left, and «Вместе», «Свернуть» and «Закрыть» at its top right; all of
  it fades with the player's own controls. One «Вместе» button opens the watch room panel
  (create, join by code, invite code, members, extend, leave) in place of seven buttons. The
  episode list opens inside the picture with a row per episode: its frame, name, length and air
  date, «Сейчас» or «Просмотрено», and a progress bar for the episode playing. «Свернуть»
  keeps the film playing in a small window in the page's corner; the same button brings it back.
  Brought closer to the mockup: the window fills the screen's height; the source pill names
  the quality the source showed («KinoGo · 2160p») and its list has a «Смотреть онлайн» heading
  and a separate torrent card; a film shows «год · длительность» under its title; «Вместе»
  shows «Создать комнату» with a code field, and inside a room its end time, the code to
  copy, members, «Продлить на 2 часа» and «Выйти»; the episode list keeps its dark look in the
  light theme and shows the playing episode's progress from the catalogue length; the small
  window is 280px with its own row (title, pause, expand, close); a click beside the picture now
  opens the same mini window instead of the old paused «Нажмите, чтобы развернуть» bar, and the
  player keeps its own controls hidden there, paused too. The episode list opens above
  the control row and no longer covers «Вместе»; its header counts watched episodes. Each
  source in the pill's list shows the quality it gave this title and a reliability bar from the
  week's source metrics, where known. «Следующая серия сама» under the episode list is the same
  setting as «Титры: Отсчёт и переход».
- Torrent inside «Кинозал»: the releases open over the picture with three cards (each with its
  own «Смотреть», the best quality marked) and «Все раздачи (N) ›» for the full list with its
  filters; preparation is a card of four steps in the picture. «Все раздачи» lists releases as
  cards: a quality square, the release type, language and tracker, size, a seeders bar and its
  own «Смотреть»; the saved downloads moved behind «Уже скачано (N) ›». «Скачать на потом» on a
  card starts the download without playing it; the torrent card in the source list names the
  best quality found («До 4K, начнётся почти сразу»); with MediaPlayer 0.1.9 it asks MediaPlayer to
  start the download directly instead of opening and closing a playback session.
- Downloads page with MediaPlayer 0.1.9: «свободно N ГБ» and the whole disk in the storage bar
  (downloads, other files, what is still to download, free space), «Загрузки N ГБ» in the
  retention line, and «хранится ещё N дней» on finished films. An older MediaPlayer keeps the
  previous view. While a torrent plays, the
  source pill reads «Торрент · 2160p» and «Скачано N%» with the speed opens a small window:
  title, quality and size, progress, time left, «Пауза», «Удалить» and «Все загрузки ›», which
  opens Downloads in a new tab. The film page gets a «Скачать» square naming the best quality
  («4K»; the best with at least three seeders, found by one background search once MediaPlayer is ready) that opens
  the player straight on the releases.
- Downloads page redesigned: a heading with a summary line (count, size on disk, active
  downloads, speed) and a storage bar (ready, downloading, still to download) with the folder
  and retention; filters with counts in one row beside search, sort and «Выбрать»; «Качаются и
  ждут» as rows with progress, speed, time left and peers; «Готовы к просмотру» as a poster
  grid, a series opening its episodes below its row. Filters, search, sort, bulk actions and
  the delete confirmation work as before; checkboxes appear after «Выбрать». Rows say «Смотреть с
  45:00» or «Смотреть S2E5» from the saved position, posters show how much was watched, and an
  empty page shows one line about retention instead of the storage block.

- A title Kinopoisk knows but has too few votes for (Kinopoisk's «рейтинг формируется») shows
  «КП» with a clock on cards, the vote count in its tooltip, and «Формируется» on the film page,
  instead of «КП —».
- A Home or catalogue card the Kinopoisk search cannot match alone now opens «Какой это
  фильм?» instead of an error: Kinopoisk's results with poster, year, country, running time and
  director, and the chosen title is remembered for that card.
- Cards of titles that are not out yet show one «Скоро» badge with a clock on the poster,
  with the year or the premiere date when it is known («Скоро · 2027», «Скоро · 18 дек.»),
  instead of two empty «КП —» and «IMDb —» badges.
- Skip the opening and the credits in series and anime: the player shows «Пропустить
  опенинг» / «Пропустить заставку» (and «Пропустить пересказ») over the intro, and at the
  credits «Следующая серия» with an 8-second countdown, or «Пропустить титры» when a scene
  follows them. The timings come from AniLiberty and AniSkip v2 for anime and from TheIntroDB
  and IntroDB for every series. The right season is found through ARM, AniLiberty or Shikimori
  instead of MyAnimeList pages. Each answer is checked against the length of the video really
  playing. Without timings, the last two minutes of a long episode still offer the next one.
  The player asks for the episode playing whenever its video loads, so the button now also
  works after «Смотреть», after the provider's own episode menu and on Seasonvar, HDRezka
  and AnimeGo. The player menu has «Заставка» (button, automatic or off) and «Титры»
  (countdown, button or off); nothing is automatic in a broadcast or a watch room, and
  automatic skipping seeks once per segment. Veoveo and the Kodik and Sibnet frames stay
  without it.
- «Новости», server side and data layer (the page itself comes later): the scheduled
  `collectNewsFeeds` function reads 30 RSS feeds of 26 sources every 10 minutes (film and TV
  outlets such as Variety, Deadline, THR, TheWrap, Screen Rant and Collider with their movie and
  TV feeds, four anime outlets including Crunchyroll News at its working feed address, and twelve
  official studio and streaming YouTube channels for trailers; TheWrap replaces Empire, which has
  no working feed). It uses ETag and If-Modified-Since, keeps each feed's health for a «не
  отвечает» mark, and takes only what the feed holds (title, teaser, full RSS text without HTML
  or tracking, picture). One story from several outlets becomes one item with «ещё N изданий»;
  items get a category, types (trailer, casting, release date, renewal, cancellation, box office,
  review, festival, rumour), a possible-spoiler flag and links to TMDB titles and people.
  Firestore holds 7 days: a head document, one document per day and the texts apart, so opening
  the page costs 1-3 reads and opening an item at most one. `NewsFeedService` reads and caches
  the feed in the browser and filters it by the user's news settings (categories, types,
  sources, «Только моё», words, spoilers), saved locally and in the profile.
- «Новости» in Russian: eight Russian-language sources join the collector (DTF «Кино и
  сериалы» through DTF's own JSON timeline, since its section RSS serves 2016 entries; Film.ru,
  Kinonews, Мир фантастики, Cinemaplex, Кино-Театр (cinema news only, decoded from
  windows-1251), Shikimori and KG-Portal). Every item and source has a language and a kind of
  material: editorial, blog or promo (DTF's own news, user posts that made its popular list
  with 5+ likes, company and service blogs). Russian headlines get their own rules for types,
  spoilers and categories, a new `digest` type marks lists, tops and weekly round-ups in both
  languages, Russian titles are looked up on TMDB in Russian, linked titles carry their
  production countries, and one story told in English and Russian becomes one item when both
  are linked to the same title with the same type within a day. News settings (version 2):
  languages, which language leads a two-language story, foreign or Russian and CIS titles,
  kinds of material and digests.
- «Новости», the page and its settings: «Афиша» → «Новости» (`src/pages/news/`) shows the feed in
  one 720px column, newest first by day, and loads the next day as the end nears. A row has the
  item's picture, else a TMDB still of its title, else the outlet's mark; labels, headline, teaser,
  «ещё N изданий» and the linked title. It opens in place with the full RSS text, the trailer
  playing in the extension's player, every outlet and «Открыть на сайте». Above the feed: one row
  of quick filters (category, «Типы ▾», «Только моё» by the user's bookmarks), one quiet line with
  what the settings hide and the J/K/O/M keys, and a foldable «Главное за сутки». Read items are
  muted, «Вы остановились здесь» marks the last visit, and each item's menu hides its type or
  source. Chrome's Translator API translates on request or headlines at once. «Афиша» shows a dot
  and the count of new items. Settings → «Новости» edits categories, types, «Только моё», words,
  spoilers, sources (an outlet whose feed fails shows «Не отвечает»), translation and view under
  the common Save/Reset.
- «Новости» in two languages, page side: an item shows a quiet RU/EN mark beside its outlet (and
  each outlet in «ещё N изданий» shows its own), and «Блог» or «Промо» on posts of that kind.
  Translation goes into the extension's language from the item's language (ru → en in the English
  interface), and «Перевести» is gone from items already in that language. Settings → «Новости»
  adds «Языки» with «Если об одном пишут на двух языках», «Вид материалов», «Происхождение
  тайтлов», the type «Дайджесты и подборки», and sources grouped «Англоязычные» / «Русскоязычные»
  with a switch for each group. The feed follows them: a story told in both languages leads with
  the copy `preferLang` picks (its outlet, headline, teaser, picture and time), and blogs and promo
  posts appear only once turned on.
- «Новости»: the feed's settings open on the page itself, in a panel on the right (the whole
  screen on a phone) with the same blocks as Settings → «Новости». A change reaches the feed at
  once and is saved to the profile without «Сохранить»; Esc or a press outside closes the panel
  and focus returns to its button. Settings → «Новости» stays and shows changes made on the page.
- Mini-games moved from a dialog to a page of their own, «Мини-игры» (`src/pages/games/`), which
  the bar's games button and its phone-menu copy now open. The page is a catalogue in three groups
  (Salvo, Battleship and chess, which keep their own pages; the arcade games; the film games) with
  each game's art and its stored record. A game opens on its own screen: the board takes the whole
  height under the bar (Tetris's well grows from 480 to about 750 px on a 900 px window), a rail
  on the left switches games, the panel on the right keeps the score, pieces and controls, and a
  button puts the screen in full screen. The address follows the game (`games.html#snake`), so
  Back, links and reloads work; Escape and the rail's first button return to the catalogue and
  ask first when a round has points. The edges of the 3D scenes fade into the page instead of
  ending in a box. Salvo's «Все игры» link leads to the page. Each 3D game also got its own
  camera: Tetris's well is seen straight from the front through a long lens, as an upright
  column that only sways a couple of degrees with the pointer; Snake's platform is seen from
  high above, like a map, so the arrows match the screen; 2048 is seen straight on from the
  front and above, square to the screen, with taller blocks, and its empty nests now show on
  the dark floor. Neither Tetris nor 2048 is turned sideways any more. All three are framed in the middle of
  the board's box (`cameraFit.js`); 2048 no longer sits low in it.
- Where you stopped is shared between the extension and the Android TV app. Each title has one
  small `watchProgress/{uid}_{kpId}` document in Firestore with only the current season,
  episode and position; changing the episode overwrites it, so no per-episode history is kept
  in the cloud. Both sides send it with their regular progress saves (an unchanged position is
  not sent again) and take a newer one when a title opens, and the extension's Bookmarks,
  Profile and Home «Продолжить» take all of them. The newer save wins, and a 0 never replaces
  a real position of the same episode. Signed-out viewers and the TV's guest mode keep progress
  local. The Firestore rules (owner-only, shape checked) are deployed. Checked live: the TV sent
  «Менталист» S2E5, the extension's Bookmarks page took it in place of its older S2E3, and a
  write from the extension was accepted by the rules.
- New «Прокат» page, a section of the top bar. «Сейчас в прокате» shows the current US and
  Canada weekend chart from The Numbers: rank and movement, new releases, weekend gross and the
  change, theaters, per-theater average, total and days in release, with the weekend total
  against the weekend before. «Рекорды» lists the all-time top 100 worldwide (with the US and
  rest-of-world split) or in the US and Canada. «По жанрам» and «По годам» switch between
  «Мир» (the default: the 100 films released in a year that took the most worldwide, over their
  whole run, with their US and Canada share) and «США и Канада» (the 100 top-grossing films within
  the calendar year). The worldwide table has no genres, so a film takes The Numbers' US genre and,
  without a US release, its first TMDB genre in The Numbers' terms; TMDB is asked only for the
  year on screen, and the twelve-year trend counts the films whose genre is already known.
  «По жанрам» shows each genre's share of a year's
  100 top-grossing films, its gross and number of films; picking a genre shows its gross, film
  count, average per film and tickets, its share in each of the last twelve years (a year opens
  on click) and every film of that genre with its place, distributor, gross and tickets.
  «По годам» compares the yearly totals with their values on the bars; picking a year shows its
  change against the year before, tickets sold, the No. 1 film and films over $100M, its genres
  (a click opens that genre for that year) and distributors (a click keeps only their films),
  and the full top 100, where a film carried over from the year before says so. A note explains
  that the figures are real US and Canada grosses for that calendar year, not the whole market.
  Distributor names The Numbers cuts short («20th Century Stud…») are shown in full. Films get their Russian title and poster from TMDB and open their page.
  Matching reads titles the way both sites write them (apostrophes, «Part II», «Four», added
  «Disney's» or «The Movie») and finds films made outside the English-speaking world by their
  English title; on the saved charts 2 of 321 films stay unmatched, against 23 before. A film
  with no sure match keeps its English title and no link. Charts are cached (the weekend
  for 6 hours, records for a day, past years for 30 days) and read one page at a time; when
  The Numbers does not answer, the last copy shows with a note. The Numbers no longer publishes
  market-by-year or genre pages, so those two tabs are sums of the yearly top 100 and say so.
- Two more ways into «Прокат». Home has a «Сейчас в кино» row with the weekend's top six
  (rank, poster, weekend gross, «Весь прокат»); it sits below Films and stays hidden until the
  chart is there, so nothing above Films moves. A film page shows its place in the finance
  block, matched by its The Numbers page or, when that page is not found, by title and year
  (a new film's page often is not): «№2 в прокате США и Канады ·
  уикенд 20 ноября» with «Весь прокат» for a film in this weekend's chart, or «№12 среди самых
  кассовых фильмов мира» with «Все рекорды». Both links open «Прокат» with that film's row
  marked and scrolled into view, and the full chart opens if the film is below the top 20.
- Rebuilt, shorter navigation bar. «Случайный» and «Оценённые» stay in the bar; «Эфир» and
  «Прокат» live in «Афиша ▾» («What's on»), which is always there and highlighted when the open
  page is in it, and sections that do not fit join them there, so new sections need no new
  room. On the right, search, «Моё ▾» («My lists»: bookmarks, calendar and downloads, the last
  only once MediaPlayer is set up), radio with games, and the account are split by thin lines;
  counts belong by their rows in «Моё», and its button shows one small square mark while any
  has something new. The account name shows from 1280px up.
  The radio is now one button (moving bars while it plays) with its player under it: the
  track, play/stop, volume and the station (Anison FM or Radio Nami, the same setting as in
  Settings). Clicks inside the player keep it open. It no longer covers the logo and
  «Случайный» on screens narrower than about 1540px, and it now works on phones too. On
  phones the bar keeps search, radio and the account, and the menu lists the sections,
  bookmarks, calendar, downloads and games.
- Tetris in 3D, and Battleship on the open sea. Tetris now plays in a well of light hanging in
  empty space (`TetrisRenderer3D`, loaded when the game starts): no box or frame, its edges are
  glowing tubes that take the falling piece's colour and turn red when the stack nears the top,
  its back is a faint grid of light, dust drifts behind it, and the blocks are glossy cubes lit
  from inside. A ghost marks the landing spot, the camera leans with the pointer and the piece,
  and turns, landings, hard drops (a streak and a shake), cleared rows (a flash, the blocks
  burst and the rows above settle) and the end (the stack goes grey from the top) are animated.
  Rules, keys, swipes, scores and overlays are unchanged; without WebGL or after a lost context
  the flat board plays on, now with lit rounded blocks. Battleship lost its board and frame: each
  field is a patch of open sea that darkens and fades out past the field, the grid is light
  projected on the water, buoys with blinking lamps mark the corners and sides, and the
  coordinates glow on the water. Ships got planked decks, a dark waterline band, window glass,
  lifeboats, radars and anti-aircraft guns, a wake while afloat and an oil slick once sunk.
  Shells fly in on an arc with a trail, hits flash and light the water with sparks and a
  fireball that cools to soot, misses throw up spray and mist, a sinking ship goes down in a
  chain of blasts under a column of smoke, and the sight glides between cells over a soft glow.
- 2048 in 3D, and a richer chess set. 2048 now plays in WebGL (`Game2048Renderer`, loaded when
  the game starts) with no board or frame: heavy glossy blocks with bevelled rounded-square
  bodies and numbers on their faces hover over shallow nests in a bare floor. The bigger the
  value, the taller the block, the higher it floats and the brighter it glows (2048 is gold);
  each casts a soft shadow on the light floor and its own colour on the dark one. Blocks bob
  gently, lean into their slide, drop into their nest when they appear, jump with a flash when
  they merge and rise toward the pointer. Rules, keys, swipes, scores, the best tile and the overlays are unchanged; without
  WebGL or after a lost context the flat board stays. Chess has a maple and walnut parquet
  board in a lacquered walnut frame with brass inlays and engraved coordinates, boxwood and
  ebony pieces with brass and silver fittings, a carved knight (ears, mane, narrower muzzle),
  a slit bishop's mitre, a pointed queen's coronet and warmer studio light. Moves lean into
  their hop and land with a squash and a ripple, a captured piece is knocked over and spun off
  to the tray, legal-move markers grow in, the selected piece stands in a pool of light, a
  checked king shudders under a pulsing red glow and a mated king falls over and stays down.
  Shadows are redrawn only when pieces move. Rules, the bot, online play, ARIA and the flat
  board are unchanged.
- Snake in 3D, and a richer Salvo («Залп»). Snake now plays in three.js (`SnakeRenderer3D`,
  loaded when the game starts; the view grew to 400 px) on a platform of 400 separate glass
  tiles floating in the dark, with no board or frame: tiles sink and glow under the snake and
  fade behind it, warm up round the apple and ripple out when it is eaten, and the field simply
  ends where the tiles do, over a soft glow in the void. The snake is a chain of glossy rounded cubes that slides smoothly
  between ticks, tapers to the tail and shows each meal as a bulge travelling down its body; the
  head turns where it goes, has eyes and flicks its tongue. Apples spin, glow and light the
  board (every fifth one is gold, with orbiting sparks); a meal bursts into sparks with a ring
  and a «+15»/«+50» popup, and a crash turns the snake grey and pops it segment by segment
  before the overlay appears. Rules, keys, swipes, boost, pause, stats and overlays are
  unchanged; without WebGL or after a lost context the flat board stays. Salvo draws into an
  HDR, multisampled frame with bloom, grading, a vignette and a short flash for big blasts:
  lit clouds, sun rays, misty ridges with a tree line, desert terraces, glacier peaks and a
  glowing volcano; terrain with smooth anti-aliased edges, bevel lighting, round pebbles, grass
  over the rim, magma veins and lava light from below; water with caustics, glints and foam on
  the shore, lava with dark crust and heat haze; explosions, rockets and muzzle flashes light
  the ground and the fighters, explosions get billowing fire, a shock ring, embers and two layers
  of smoke; fighters, crates and graves have contact shadows and the fighters' labels a health
  bar. The simulation, the rules and the server copy are untouched. In the light theme the
  games' «Игра окончена» / pause overlay no longer turns its title and score dark on the dark
  board.

- Admin «Проверка ID» is one automatic queue. The two tabs (TMDB → Кинопоиск for Home,
  Кинопоиск → IMDb for ratings) are merged: Home titles without a Kinopoisk card and Kinopoisk
  films without an IMDb ID share one list with «Главная» / «Оценки без IMDb» filters and Home's
  top 12 first. Opening the section checks every task not looked at for a week, without a click:
  IDs the catalogs already know (Kinopoisk's own TMDB/IMDb IDs, the app's TMDB → Kinopoisk
  resolver), then a search by name, year and type (a single exact fit is taken; TMDB is searched
  again without the year), and only then DeepSeek through the new admin-only `identityAiJudge`
  function. Answers above the chosen confidence (80–95%, or «Никогда») are saved, a title missing
  from the other catalog (or on TMDB without an IMDb ID) is deferred for 14 or 30 days, and the
  rest stays with an «ИИ?» mark, its reason and the best guess opened first, so the admin only
  confirms. A film never goes to a series and a year more than 1 apart (2 for series) turns a
  match into «Не уверен», whatever the AI says. Films reported as «Unknown Title» get their name
  and year from Kinopoisk. A ratings task takes an IMDb ID, an IMDb link or a TMDB link and shows
  the TMDB title before «Подтвердить»; «Нет на IMDb» defers it. Without a DeepSeek key the check
  runs on the rules alone. The DeepSeek key goes under «API-ключи» (Secret Manager; the table
  shows its balance) and never reaches the page; the block shows tokens spent and an upper cost
  estimate. Links the check saved carry an «ИИ» mark.

### Fixes

- Alloha and KinoGo films play again: the extension no longer changes the `User-Agent` of
  requests to Alloha's stream CDN. The CDN refuses single User-Agent strings for a while, not
  a Chrome version, and the session rule added for Chrome 158 (first the full version, then
  `Chrome/157.0.0.0`) had moved every request onto a refused one, so all three mirrors
  answered 403 and the sources were marked dead within two seconds. The rule
  (`providerUserAgent.js`) and its three CDN host permissions are removed. When every Allplay
  mirror does return 403 and wraps around, `provider-ad-guard.js` stops the loop and fails over
  cleanly (and unmounts dead frames on terminal failure). `BaseParserService.renderPlayer` and `PlayerSources.getSourceProbeJob` skip
  known-failed `.ws` balancer embeds when a healthy embed exists (`stravers.live`, `stloadi.live`,
  `cinemar.cc`), and `KinogoParser` ranks `kinogo.my` ahead of the unreachable `kinogo.gg` mirror.
- Another cut of a film (Alloha's «Режиссерская версия» next to «Театральная») finds its credits
  in seconds when the other cut's are already known: the player first checks two frames where
  the same credits would begin in this cut, and only when the picture disagrees runs the full
  search, which took about half a minute before «до титров» appeared. Nothing is shown before a
  frame confirms it.
- Films whose end credits are coloured text on black (red-orange names in «Подержанные
  автомобили», 1980) now get their «титры» chapter and «до титров» time: the credits check
  accepted only white text and turned every such frame down. It now looks at the colour of the
  black around the letters, not of the letters. The rating card already came near the end
  without credits; it is still not offered for a film the viewer has rated.
- When a source has a film in one quality only (Alloha and KinoGo carry «Подержанные
  автомобили» as a single 592×320 stream), the player's «Качество» names it («320p — другого
  источник не даёт») instead of «Авто» with a lone «Автоматически», which looked like a broken
  menu.
- `npm run test:live:player -- --reload` waits until the reloaded extension answers before it
  opens the first title: a page opened too early had no `chrome.tabs`, and the run stopped there.
- Fixed seek stalls and quality rounding across provider players: `provider-buffer-keeper.js` now
  leaves Allplay's `hls.js` MSE buffers alone instead of blocking 4K seek flushes;
  `PlayerGhostPreview` immediately cancels background thumbnail/credits work on main-video seek
  (with an 8 s cooldown and gentler 1.5 s remote pacing); `provider-ad-guard.js` recovers stalled
  Allplay seeks via `hls.startLoad` / `hls.recoverMediaError`; and `SourceQualityMemory` plus
  `player-cleaner.js` snap odd-pixel wide encodes (such as 3841×1608) to standard height rungs so
  the pill shows `2160p` instead of `2161p`.
- Fixed player, modal and MediaPlayer defects: scoped `<video>` listeners in `player-cleaner.js`
  to prevent `[SkipError]` stale-video warnings when switching extension-page sources (such as
  HDRezka to Rutube); propagated non-numeric source quality labels (`WEB-DL`, `WEBRip`) into the
  player's Settings → «Источник» menu; fixed light-theme white-on-white text in «Кинозал»'s
  auto-next prompt; raised `RatingDialog`'s overlay z-index above `#videoPlayerModal`; and used
  `isTorrentAvailable()` in `WatchEntryPage` so TV series with MediaPlayer television support
  keep the torrent entry card and fallback action.
- A source that opens but never sends its video now says which source and, for a series, which
  episode it lacks («Alloha» не отдаёт серию S2E5…), and that another source may have it, instead
  of a bare «видео так и не запустилось».
- «Какой это фильм?» shows every poster (Kinopoisk's poster by ID when the search page has not
  drawn one yet) and waits for the Kinopoisk ratings of the results.
- After a title is picked or found from a Home card, the card asks for its ratings again instead
  of keeping «КП —» from before; a title picked by hand gets its ratings even when its name
  differs from TMDB's.
- Cards whose name several Kinopoisk titles share (TMDB's 호프, «Надежда» 2026) open the right
  film and get its ratings: the search compares TMDB's countries and running time with the
  Kinopoisk search page instead of giving up with «Этого фильма нет в Kinopoisk».
- Home page: a card with a long genre line («Невероятные приключения ДжоДжо») no longer
  widens its column and stretches the whole row; the line ends with an ellipsis and all
  six cards keep one width.
- «Новости», «Прокат» and «Мини-игры» load the shared number stepper like the other pages, so
  their number fields (the feed settings panel among them) get the extension's own arrows.
- «Новости»: switching off a language (or anything else) in Settings now reaches an open
  «Новости» tab at once, and that tab no longer undoes it: its item menu and the fold of
  «Главное» used to save the tab's own older copy of the settings, bringing English news back.
- Admin «Оценки каталога» now works on ratings, one row each, instead of one page of cached
  films that showed only the latest rating. Search (film, ID, user, e-mail or comment), the user
  list (now filled, with counts) and «Показать» (all / with text / with a review / without text)
  filter every rating, and pages follow the filtered list. Each row has «Изменить» (score, comment,
  review) and «Удалить»; bulk «Удалить оценки» removes only the selected ratings. Admins may now
  edit other people's ratings in the Firestore rules (deployed), and deleting a rating no longer
  touches the admin's own collections.

- «Продолжить» on a series no longer brings you back to the credits of an episode you
  finished. A position at 90% of the episode or within its last 3 minutes (at most 15% of it;
  films are not affected) counts as watched through: the button then says «Продолжить · S1E10»
  and starts the next episode from its beginning, across a season boundary too, never from the
  last special into season 1. The episode length comes from the saved progress or, without it,
  from TMDB's runtime; with neither, the button stays on the episode where you stopped. When
  the next episode is announced but not out, the button says «Пересмотреть · S1E9» and the card
  beside it keeps the date of S1E10; on its air day the button offers it by itself. The rule is
  one shared function (`resolveWatchTarget` in `PlaybackSelection.js`) for the hero button, the
  «Смотреть» flow and the player's start; the stored progress and the TV app's
  `watchProgress` document are unchanged, and episode completion marks still need a reliable
  source.
- Announced episodes and seasons no longer pass for released ones (seen on «ДжоДжо:
  Невероятные приключения», whose season 6 listed 12 episodes while the 12th airs on 4
  December). The seasons tab, the player's «Серии», the episode arrows, auto-next and the
  «next episode» take only what is out: a season's count stops at TMDB's last aired episode,
  regular seasons with nothing out (announced, empty) are gone, and undated placeholders after
  the last aired episode are dropped. In the seasons tab a dated future episode stays visible,
  muted, with «Выйдет 04.12.2026», and out of the counts; an episode counts from the start of
  its air day in local time. Episodes listed twice by TMDB show once. Home's airing anime no
  longer labels a season that starts next week as a new season.
- The player's subtitles button no longer turns into a solid blob. Toggling it used to paint the
  fill of the frame's outline, which covered the text lines (white when on, grey when off). It
  now switches between two drawings of the icon set: the outline `SUBTITLES` when off and the new
  `SUBTITLES_FILLED` (a solid frame with the lines punched out) when on, and reports the state
  with `aria-pressed`.
- Watching, after five audits of the watch path:
  - The automatic switch to another source now also covers an episode that never starts in the
    same frame (KinoGo, Ex-FS, Collaps) and a film that stops mid-way (a video error, a lost
    stream, or buffering that lowering the quality does not cure): the next source continues
    from the same second. Sources that cannot report a start (Veoveo, Rutube, YouTube) are no
    longer tried silently; when only they are left, «Ни один источник не запустился» offers
    them as buttons.
  - The last source is remembered only after it really started, «Попробовать другой источник»
    skips the sources that already failed, a frame that never loads counts as a failure, and a
    failure that arrives during a switch is no longer lost.
  - Shorter waits: a source that loads but does not play is given 12–20 s (from its own start
    times, 15 s without data) instead of 30 s, extended while an advert or the provider's
    loader is playing; a frame that does not load at all, 10 s instead of 17. «Смотреть» waits
    for a better-ranked source at most 2.5 s once one is found.
  - Waiting says «Пробуем „X“…» instead of «Источник недоступен» with three buttons. The final
    screen says «Ни один источник не запустился», tells a missing connection apart from a
    title no source has, says «сериала» for series, and its «Повторить» searches again.
  - Alloha, Collaps, KinoGo and Ex-FS get the «Следующая серия через 10 сек» countdown at the
    end of an episode, like Seasonvar and AnimeGo.
  - The main button says «Продолжить · S2E3» or «Продолжить с 1:12:30» when there is a saved
    position, with «С начала» next to it, and the player briefly says where it resumes. The
    series title is no longer cut off at phone width.
  - The real picture height each source played is remembered per title, and a source with a
    clearly better picture for that title moves ahead of worse ones.
  - Buffering steps the quality down first and, at the lowest quality, moves to another source
    after about 20 s of stalling.
  - A provider that breaks while searching (an HTTP error, a parse failure, a timeout) is
    recorded as a failure instead of looking like a missing title, Veoveo's token is renewed
    when it answers with an empty page, and an anonymous daily per-provider summary of
    failures (no user or title data) goes to Firestore (`sourceHealthReports`), shown on the
    admin page.
  - Faster start: `hls.min.js` is loaded into a provider frame only when the progress bar is
    first hovered, HDRezka, AnimeGo and Seasonvar no longer search twice per page, misses are
    cached for a few minutes, and search results survive reopening the page.
- Sources are ranked best first, by kind of title, from the same live check, both for «Смотреть»
  and in the source list. Films and series: Alloha, Collaps, KinoGo, Ex-FS, HDRezka, then the
  rest. Anime: AnimeGo, Alloha, KinoGo, Collaps, Ex-FS. Veoveo is always last: it shows its own
  adverts and needs a press in its frame. A source that keeps failing for this viewer still
  drops behind the working ones, and a remembered or explicit choice still wins.
- Sources, after a live check of KinoGo, Ex-FS, Alloha, Veoveo and Collaps in the owner's Chrome:
  - Collaps works again. The Venom balancer's "actual" domain (`corevia.ws`) answers 422 to
    everything, and the extension was rewriting working `nextembed.ws` addresses onto it.
    `BalancerDomains` now marks a domain that answers 422 as failed for 12 hours, keeps the hosts
    the sites print, and finds a working domain itself (`recover()`). This also fixes KinoGo and
    Ex-FS links on the same balancer.
  - Allplay frames (Alloha, and KinoGo and Ex-FS series): films get «Озвучка» and, where there
    are several cuts, «Версия». The quality menu lists Allplay's real qualities, up to 2160p,
    instead of only «Автоматически».
  - Provider players no longer start muted. The saved volume is applied once the film plays, the
    mute button restores the saved level instead of 100 %, and a mute the provider forces is
    never saved as the viewer's volume.
  - The chosen dub is remembered per title and comes back after a reload or a reopen.
  - KinoGo's Cinemar frame starts at its highest quality instead of 240p, lists its dubs and
    resumes where the viewer stopped.
  - Series on Ex-FS and KinoGo open the chosen episode instead of the last one. A season change
    no longer drops to episode 1, and the arrows follow the source's own seasons («Магическая
    битва» on Alloha). A missing episode shows a notice instead of silently switching source.
    Season 0 is labelled «Спецвыпуски» instead of «undefined сезон».
  - Ex-FS finds titles past its first search page («Начало») and reads its new results markup.
    Films resume from the saved position.
  - Pause and seek save the current time at once, and a picked episode is saved right away, so a
    quick reload no longer reopens the old episode or time. A film the provider splits in two
    parts opens part 1.
  - Quality labels follow the real height (540p, 720p) instead of «480p720», and dub names lose
    stray line breaks.
- Android TV app: the TV no longer goes to sleep in the middle of a film. Media3's Compose video
  frame does not keep the screen on, so the TV's 10-minute screen-off timeout put it to sleep
  while a video played. The player now keeps the screen on while a video plays or buffers, in
  the player and in «Эфир» (YouTube items included); paused, the TV's own timeout applies again.
  Checked on the owner's TCL: the app holds the screen while playing and releases it on pause.
- «Прокат»: two cards side by side now start at the same height. The right one («Где собрали»,
  the open genre) used to sit 20px lower because the spacing meant for stacked cards also
  applied inside the two-column grid.
- «Прокат» after an audit. Posters and other answers arriving in the background now update the
  page in place, so the keyboard focus, a text selection and loaded posters stay put. A page The
  Numbers does not answer within 15 s counts as failed (the last copy shows, or an error with
  «Повторить»), instead of a skeleton forever that also held up the other years. A page that
  comes back with no films (a bot check, changed markup) no longer replaces the saved copy and
  is not kept; an empty chart shows its own message. «Рекорды» keeps errors apart for «Мир» and
  «США и Канада», so one failing no longer blocks the other. The running year shows no change
  against the whole year before (The Numbers has no same-period figure) and its bar is dashed
  and starred with a note under the chart. Opening «По жанрам» or «По годам» in «Мир» no longer
  starts hundreds of TMDB searches for twelve years: one queue of four searches serves the whole
  page, rows on screen go first, and only the shown year looks up genres. A film whose year is
  known no longer matches an undated TMDB namesake. Errors use the shared error card and
  button, the disabled year arrow is dashed rather than only faded, a broken poster turns into
  the empty frame, chart labels keep their 11px at any width (two-digit years when narrow),
  tables are named regions you can scroll with the keyboard with a header that stays in view on
  long lists, and the tab row no longer shifts when a tab is chosen. Only the latest previous
  weekend is cached now instead of one entry a week. Checked with new service and page tests and
  in headless Chromium on fixtures (both themes, 1280 and 400px, error and empty answers); not
  yet in the installed extension against the live site.
- Navigation bar after an audit. On Home the phone menu opened and shut in the same click, because
  the page made the bar twice and bound the burger twice; the bar's controls are now bound once,
  so on narrow windows (or at 200% zoom) the sections, bookmarks, calendar, downloads and games
  are reachable again. The sections stand in the middle of the page whenever the sides leave room,
  and the open search field no longer covers them: the ones under it move into «Афиша» meanwhile.
  On narrow windows the radio panel and the search field stay on screen (they used to run off the
  left edge), and turning games on with the radio off no longer leaves two lines side by side.
  The open page is announced to screen readers, keyboard focus has a clear ring while a click shows
  none, the radio's play, stop and volume have names, the stations are toggle buttons, and the
  radio and menu buttons look pressed while open, and Escape returns focus to the button of the
  menu it closes (the account menu's Escape used to close every menu at once and leave focus
  inside). In the light theme the sections are grey again
  with the open one dark, as in the dark theme. Turning the radio on or off in Settings now reaches
  open pages. Checked with a new test (`tests/navigationBar.test.cjs`) and in Chromium on a page
  with the real bar (both themes, 1280, 1000, 800 and 360px); not yet in the installed extension.

### Refactor

- The film page's controller (`movie-details.js`, 12,600 lines) is split: seven method groups
  moved verbatim into installer files beside it (`RelatedTitles.js`, `CreditsAndVideos.js`,
  `SeasonsBrowser.js`, `EpisodeNavigation.js`, `WatchActions.js`, `PlayerSources.js`,
  `PlayerHost.js`), leaving the controller, page lifecycle, hero render, provider ratings and
  personal actions in a 4,300-line `movie-details.js`. No behaviour change: every installed
  method has the same source text as before.

### Docs

- Add the clickable mock-ups the box office work was decided on: `docs/mockups/box-office.html`
  (the page, Home's row and the film page's link, under the real navigation bar in its full,
  plain and guest states) and `docs/mockups/navbar.html` (a «Кино» menu, a side rail, the
  current bar with «Ещё», and the mix that was built). Both are served over HTTP from the
  repository root.

</details>

<details>
<summary><strong>1.5.13</strong> — the extension becomes «Сеанс», three sources by Kinopoisk ID, ambient light, a map of countries, studio pages, soft cursors and TV sign-in</summary>

### Features

- The extension is called «Сеанс», «Screening» in English: in Chrome's extension list and toolbar (by Chrome's language, through _locales) and in page titles, the popup, the sign-in window, the live channel and the admin panel (by the extension's language). The README is renamed too. MovieList Hub and MovieListSetup.exe keep their names, since that is how the Windows program is installed.
- Player: three more sources, «Collaps», «Alloha» and «Veoveo», found by the title's Kinopoisk ID instead of a search on a site, so a namesake or a remake cannot be picked in place of the film. Each appears in the source row when its balancer has the title. Collaps is the balancer KinoGo and Ex-FS use, asked directly, and Alloha is the one behind KinoGo's series: both get the extension's player, the episode list and the same partial progress. Alloha opens straight on the chosen episode and is opened again for another one, because its own menu fell back to the first episode after a season change. Veoveo keeps its own player and plays its adverts before the film, so it is offered after the other sources, and for a series it says to choose the episode inside its player. Alloha and Veoveo need an access token, which is kept on this computer and renewed at most once a day.
- Player: the colours of the playing picture spread softly behind the player window, like YouTube's ambient mode, on every source. Videos of the film page are drawn directly, provider frames send a small copy of their picture, and a picture that cannot be read (a protected stream, a player nested deeper) is taken from a capture of the tab, which needs Chrome's access to all sites: the player menu then says «Нужен доступ» under «Подсветка», and choosing «Вкл» asks Chrome for it once. The window and its controls stay grey; the light goes out when the player is minimised, hidden or full screen, and the choice is kept on this computer only.
- Profile: «Статистика» has a «Страны» section between «Что смотрю» and the favourite actors: a world map shaded by how many rated films and series came from each country, the countries listed like the genres, and the same films panel a genre opens (your scores by value, «Другие в расширении», orders, posters and «Страна в каталоге»). The map is drawn from Natural Earth outlines shipped with the extension, with no map service; countries too small for it are small squares, and the USSR or Yugoslavia are listed under the map instead of being handed to a present country. Country names from Kinopoisk and TMDB are now read as one country however they are spelled («США» and «United States of America», «Германия» and «Германия (ФРГ)»), so «Путешественник» counts each country once: its number can go down, while earned levels stay.
- Studio page: the studios in a film's or series' «Студии» row are links to a page of their own with the logo, country, headquarters, parent company and site, and the studio's films and series from TMDB with a films/series switch, five orders (popularity, newest, oldest, rating from 50 votes, original title) and «Показать ещё». A series opens on the series tab. Posters carry the user's own score once the card knows its Kinopoisk ID. «+N» after the first six studios now shows the rest in place instead of only counting them.
- The extension's pages have their own cursors in the familiar shapes, drawn soft with no sharp edge: an arrow, a pointing hand over buttons, links and cards, and a text bar in fields, 28 px. They are light with a dark edge in the dark theme and the reverse in the light theme; the player keeps the light ones in both themes, full screen included, and Windows high-contrast mode gets the system cursors back. Settings → General → «Курсор» turns them off or changes the style (one for now, «Мягкий»), the size (24–32 px) and the roundness, with a preview in both themes; a change applies at once on every open page and is kept on this computer. Provider frames inside the player and the less common cursors (dragging, waiting, not allowed, resizing) stay the system ones. The images live in `src/shared/styles/cursors.css`, other styles write `var(--cursor-pointer, pointer)` and the like, and `npm run test:visual-design` checks it.
- Android TV app (`android-tv/`, in progress): a native app for Google TV built from the approved mockup, in Kotlin with Compose for TV and Media3, on the extension's Firebase project. The design system and screens follow the mockup: sign-in by QR or code with a guest mode, Home with «Продолжить», «Эфир», «Буду смотреть» and «Популярное», the title page with seasons, episodes and the «Источник» panel, and search with an on-screen keyboard. Bookmarks are the extension's own (`favorites`, one status per title, written with the extension's fields). The catalogue comes from `movies` and a local cache before the Kinopoisk proxy, with a stop when the shared Kinopoisk quota runs out. Progress follows the extension's rules and is kept on the TV for now. Sources are ported natively: Collaps by Kinopoisk ID (DASH up to 1080p, HLS as a fallback, dubs as audio tracks), Seasonvar, AnimeGo/Kodik and Rutube (position only), all with fixture tests. The player keeps a single Media3 player with a fixed memory budget, fetches expired links again, steps Kodik's quality down on stalls, and counts down to the next episode. A film starts within a few seconds even when a higher-priority source never answers, and a source the viewer picked is never skipped for a faster one. The controls follow Lampa's player: one progress bar where holding the arrows seeks in growing steps and the jump happens after you let go, OK there for pause, and one row underneath (episodes, play/pause, quality, settings). Labels show the episode, quality, source and dub. Collaps plays 1080p DASH on the TV's hardware VP9 decoder; dubs switch as audio tracks, and WebVTT subtitles are supported. Measured on the owner's TCL: a release cold start of about 0.5 s, and a Java heap of 40 MB after ten minutes of 1080p. A locked player serves «Эфир». All traffic resolves names over DNS-over-HTTPS (the router cannot resolve some provider hosts), and the aggregator hosts behind Alloha and Veoveo are refused even on redirects. Rules for the sessions working on it are in `android-tv/AGENTS.md`, risks and checks in `android-tv/docs/risks.md`.
- The TV's home screen «TCL Home» (package `local.tclhome`) is rebuilt from the installed app as `android-tv/launcher`, because its source was nowhere. It adds a «Сеанс» tile that opens the TV app. It installs over the original in place: the same key, the same Home role and the same tiles, inputs and buttons.
- Settings → «Телевизор» signs the Android TV app in to your account. It is a section of its own in the Settings menu rather than a button on the profile, so only someone who means to sign in a TV goes there. Enter the 6-character code the TV shows, then confirm on a step that names the device and the time of the request; a guest is asked to sign in to the extension first, and the TV's sign-in screen points to this section. The TV's QR code opens https://movielistdb-13208.web.app/tv, where you sign in with Google and confirm the TV from a phone.
- Cloud Functions `tvLoginStart`, `tvLoginApprove` and `tvLoginPoll` handle TV sign-in. Device codes are random 256-bit values stored only as hashes; user codes are single-use and expire after 10 minutes; requests are rate-limited. Only an approved account can confirm a TV, and the TV receives a sign-in token with the claim `device: 'tv'`. The new `tvLogins` collection is closed to clients by the Firestore rules.

### Fixes

- Player: «Смотреть» no longer settles on a source that opens but never plays for this viewer, such as one their country does not get. In KinoGo, Ex-FS, Collaps and Alloha a source counts as working only once its film has advanced a second (`PLAYER_PLAYBACK_STARTED` from the frame; adverts under 90 s do not count), not when its frame loads. If the film has not started 30 s after the start (or after the frame loaded, for a provider that shows only a notice and builds no player), the source is given up as «Источник открылся, но видео так и не запустилось» and the next one starts by itself. A click in the frame gives 25 s more, a hidden tab stops the clock, and a source that plays after all comes back. A notice that the source does not work in the viewer's region or country, in Russian or English, gives the source up at once. These starts and failures feed the per-browser source health, and a source remembered for a title (the last one or the saved choice) is no longer tried first once it has failed most of its last starts here (3 or more attempts, health below 0.3). A press on a source and a watch room still win. Health recorded before this change counted loaded frames as successes, so it corrects itself within the 7 days it keeps. The notice shown while switching («… не запустился — пробуем …») names the sources without their state («KinoGo», not «KinoGo, воспроизводится»). Checked in the owner's Chrome on «Матрица» with a simulated region notice (KinoGo, Ex-FS and Collaps given up, Alloha started), a film held still (KinoGo given up after 30 s, Ex-FS started) and a remembered source with four failures (skipped).
- Player: jumping forward inside the already loaded (grey) part of the timeline no longer starts loading over, on every source. In the extension's own player ±10 s, the arrow keys or a click there bring up no loader (it waits 800 ms instead of 150 ms where the browser only decodes, 400 ms for a short `waiting`, and still 150 ms for a jump past the loaded part), and five minutes are kept behind the playing moment instead of one. In provider frames a new `provider-buffer-keeper.js` keeps what the provider's player throws away on a seek: Venom (Collaps, KinoGo, Ex-FS) plays through dash.js 3, which removes everything but the fragment being played; now what is loaded ahead stays and up to five minutes stay behind. Measured in the owner's Chrome with `tests/live/player-seek.cjs` at intervals down to 0.1 s on HDRezka, Rutube, AnimeGo, Seasonvar, Collaps, KinoGo, Ex-FS, Alloha and Veoveo. Limits, all in Venom: presses 2–4 times a second sometimes load again, a jump back past the played fragment still does, and Chrome holds about three minutes of 1080p in all.
- VidSrc is no longer a source. It was the one source offered without an availability check, it did not answer from the owner's network, and its player sat in frames the extension could not reach. Its button, adapter and `vidsrc-embed.ru` permissions are gone; a title whose last source was VidSrc starts from the best remaining one.
- Player: Venom frames (Collaps, KinoGo, Ex-FS) change engine by themselves. They play DASH, which has 1080p there, while you watch; after three jumps within five seconds they move to HLS, which stops at 720p on that balancer but keeps everything it has loaded, so jumping forward and back plays at once; after two minutes without a jump, or at your pause a while after the last one, they return to DASH. The move is Venom's own way of changing players: the same moment and the same dub. Measured in the owner's Chrome on Collaps and Ex-FS: HLS plays about 1 s after the jumps (up to 7.5 s the first time in a session), DASH comes back after about 2 s, or unseen at a pause.
- Player: in Venom frames (KinoGo films, Collaps, Ex-FS) the dub names no longer sit on the wrong audio when the balancer's list of names belongs to another release. On «Мстители» (2012) «Рус. Дублированный» played the English original: the balancer names the four tracks «Рус. Дублированный, Укр., Ю. Сербин, Eng.Original», while the files are English, English, the Russian dub and a Russian voiceover. The frame now reads the language each track is tagged with in Venom's HLS manifest and, when several names contradict their tracks, puts every name on a track of its language («Рус. Дублированный» on the Russian dub, «Eng.Original» on the English file); a track left without a name is called «Дорожка N (en)», and a name with no track of its language is dropped. Lists that agree with their tags are untouched (checked against seven other films). Alloha has the same mix-up on that film in its own data, where each dub is a separate stream; that one cannot be corrected from the extension. Found and heard in the owner's Chrome; covered by `tests/venomAudioNames.test.cjs`. The Android TV app had the same mix-up in its Collaps source and now corrects it the same way before it lists the dubs (`VoiceLanguages` in `android-tv/sources`, one read of the HLS master per title, a failed read keeps the balancer's names); heard on the owner's TCL: «Рус. Дублированный» on «Мстители» plays the Russian dub.
- Android TV search: voice input works in place. The microphone is a small icon-only key left of the search field, and a new search starts with the focus on it. Pressing it listens through Google TV's recogniser and the remote's microphone: the words appear in the field while you speak and the search runs when you stop; pressed again it stops. The old button opened the system recogniser, which on the owner's TCL first showed a chooser between two apps and then Google's window. Android asks once for microphone access. The remote's own microphone button still opens Google Assistant: on this TV it sends the app no key event at all (measured with `getevent`), so no app can take it over. Heard on the owner's TCL: «Мстители» spoken into the remote fills the field and finds the film.
- Interface copy reads less like a template: messages no longer say «успешно … !» or «Будьте первым!», empty lists say what will appear in them, the email check shows the expected form, loaders and errors drop developer words («парсим», «метаданные», «правила Firestore») and officialese («находится на рассмотрении»), in Russian and English. Released What's New entries are unchanged.

</details>

<details>
<summary><strong>1.5.12</strong> — marathon results, genres and years in Statistics, Random filters that apply, players back, a rebuilt admin panel and far fewer reads</summary>

### Features

- Random: the open filter panel has its own «Найти фильм» that stays in view while you scroll, so changed filters can be applied after a film is already shown. «Другой фильм» on the card is a labelled button instead of a 32px icon. Genres and countries are collapsible groups with a summary, as in Search, so the panel is 521px tall instead of 915px and says how several choices combine.
- Random: «Мультсериалы» is a type of its own; before, they came up even with series and cartoons excluded. «Мультфильмы» and «Аниме» left the genres, since types cover them; saved choices move to the types.
- Marathon: «Прошлые раунды» under the current one lists every finished round with its dates, films and people; an opened round names the winner, the average of everyone's picks, and each film with its score, who picked it and who rated it how. The history of earlier rounds is complete: it is counted from the films and ratings already stored. Watched films of the running round show their score too, and a finished round is told once, by its opened history entry.
- Profile: «Киномарафоны» says how the company rates the films a person brought and which one it liked most, with a link to its round; posters carry the score and the date instead of a round number. Rating a film while it was on now counts as taking part, here and for the «Марафонец» achievement; bringing a film is no longer required.
- Profile: in «Статистика» a genre and a release decade open their films in a panel under the charts, like an actor does: how many, the average, how the other users of the extension rate the same titles, a link to the Catalogue, and posters in four orders (best, worst, recently rated, furthest from the others). Kinopoisk is not compared with: the extension is for a circle of friends. Bars inside narrow a genre to one score and a decade to one year. Nothing extra is read.
- Profile: «Недавние оценки» has a search by title over all ratings, on your own profile and on another user's; it works together with the score filter, whose bars count what was found.
- The filmography of every actor and director sorts by popularity (the default), newest, oldest, rating and title; announced and undated titles close the list (announced dates lead «newest»), ratings count their votes, and ties keep one order.
- Search: the «Фильтры» button shows that the panel is open and how many filters are on. When filters hide everything found, the page says so and offers to clear them.
- Admin panel rebuilt. A side menu groups the sections (Сообщество, Каталог, Эфир, Система) with counters that light up only when something needs a decision, and the open section stays in the address (`#users`), so a reload or the Back button returns to it. A new «Обзор» opens first: what waits for a decision, most urgent first (reports, sign-up requests, titles without a Kinopoisk link, a key running out of quota, Firestore near its limit), each with a button that leads to it, plus the live channel, Firestore reads, keys and community size, and quick actions. Ctrl+K searches sections, loaded users and the ID-check queue.
- Admin «Firestore» shows reads per hour of the free-tier day, so a spike can be placed in time; the `firestoreUsage` function now returns the hourly totals and the split between queries and lookups.
- Admin «Пользователи»: status tabs instead of a dropdown, and a user card beside the table with the actions that used to crowd every row (approve, block, delete, open profile).
- Admin «Проверка ID» shows one title at a time with the queue beside it: Enter checks a Kinopoisk ID and the next Enter confirms; after a link or «Нет страницы на КП» the next title opens. «Подобрать» searches Kinopoisk by the title and marks whether the year and the original title match; nothing is saved without the check and the confirmation.

### Fixes

- Home, Profile and Achievements no longer read every rating and every rated film again on each visit; measured on an account with 321 ratings, a repeat visit costs 92 Firestore reads instead of 510 on Home, 84 instead of 735 on Profile and 192 instead of 1,217 on Achievements, and «Статистика» 77 instead of 134. Ratings are kept in the browser and only changed ones are fetched, checked against a server-side count; Profile and Achievements take compact copies of rated films for 12 hours, so community averages there can be up to 12 hours old; finished marathon rounds are kept and only the current one is read. Switching scores, the day calendar, genres, decades and actors read nothing.
- The admin panel opens at once: it no longer waits for users, a page of films, 500 ratings and the requests in a row behind one loader. Each section loads when it is first opened, the user table shows before its counters, and counting a user's ratings never downloads them all anymore: the bundled Firestore SDK has no `count()`, so the old code had fetched every rating and collection of each user on the page, and counts now come from Firestore's server-side aggregation. The overview also fills in when the panel is opened in a background tab, and admin dates are shown in Russian instead of «6/8/2026, 6:38 PM» or «Invalid Date». Deleting a user no longer leaves them in the cached list. The admin sidebar stays in view while scrolling, below the site bar. While the admin check runs, the loader spans the page instead of a narrow column, and a check Firebase does not answer within 15 seconds ends in «Повторить» instead of an endless loader or a wrong «Доступ запрещён».
- Search leaves out catalogue stubs: cancelled projects, untitled plans and fan shorts without a poster, a description or a rating from at least a hundred people. The same holds for the popup and the Pool and Marathon search. Announced films of the next years stay, and a stub still opens by its exact title.
- Films without a Russian name show their original one instead of «Unknown Title» in search, Random and on the film page.
- Random: the last position of the votes scale («2 млн+») really has no upper limit; films above two million votes could never come up. The scale is uneven, so 10 and 100 thousand are far apart, the upper value is no longer cut to «200000», and the collapsed panel names the votes too. Years end with the current one.
- Random: when three draws find only rated or recent films, the card says so instead of passing a repeat off as new. «Вернуть по умолчанию» names what it does, covers the «Не предлагать оценённые» choice and keeps the film on screen; «Изменить фильтры» on an empty result opens the panel without resetting it.
- Search: the counter under filters shows how many titles fit, not how many were found. The upper year starts empty, so next-year films are no longer hidden, including when only the lower year is set; a year the old default had saved by itself is dropped. «Применить» without a title moves to the field instead of reporting an error, clearing filters refreshes the results, and the clear button in the field works.
- Search: the start screen, history times, the loader and the end of the list follow the interface language.
- Buttons in the light theme keep no focus ring after a mouse click, as in the dark theme.
- «Властелин колец: Две крепости» and «Терминатор 2» show their ratings again when opened from a collection, a recommendation or Home. Kinopoisk's catalogue had given their TMDB IDs to an obscure record (a 2021 fan short, a namesake), and the extension kept that link for good. Of several records with one ID the most voted now wins, a little-known one is checked against TMDB's IMDb ID, saved links are asked about again every 30 days in the background, and a page opened on such a record moves to the film itself.
- KinoGo plays in the extension's own player again: the balancer moved to `corevia.ws`. A further move needs no release. The new domain is learned from the balancer's script, wherever the sites load it from, or from an address a film page already prints, and the player's frame scripts are registered for that domain at once. A balancer frame in which they stay silent is mounted again and then replaced by the next source, so the balancer's own player is no longer shown. Inside the `.ws` zone this needs nothing from you (the extension now has access to `.ws` sites, and its scripts still run only on the balancer's domain); outside it the player asks once, and Chrome confirms.
- AnimeGo plays again: Kodik's CDN began to send pieces of video on to another of its own servers, which the stream policy refused. Pieces may now be redirected inside `solodcdn.com` only.
- HDRezka no longer keeps 360p for a film: the quality the site suggested was saved as if it had been chosen. A film starts at its best quality, and only a choice made in the menu is remembered.
- «Похожие фильмы» name the genres of films that come from TMDB instead of showing numbers.
- Pages no longer look as if they loaded several times. Rated and Profile faded out and in again when the server's answer followed the cached one; the entry now plays only when content replaces a loader or an error. Movie Details replaces the first, partial data of a film without fading, and keeps the open tab and the scroll position. Profile is painted once in the right language, and its unchanged blocks, like the Calendar's months, the Home dashboard placeholder and the Bookmarks collections, are not rebuilt. The six badges on the Profile overview no longer swap places while it loads.
- Bookmarks keep the loader until the cards are drawn; a list opened by a link said it was empty first. Ratings that the cards lack load there again.
- A search opened by a link starts with its loader instead of flashing «Enter a movie title».
- People opened by a Kinopoisk link (directors, writers, award nominees) show the posters, years and types of their whole filmography at once: one request for up to 250 titles replaces film pages read one by one until a ten-second limit. Saved people heal on the next opening, «Known for» follows votes, and Kinopoisk's «no poster» picture is no longer kept as a poster. Late posters go into the cards already shown.
- A person's page opens on the role they are known for (Nolan and Cameron on directing, DiCaprio on acting) instead of the profession Kinopoisk lists first, and facts no longer show entity codes such as `&#171;`.

### Refactor

- Players start at the best quality and stay there while the connection keeps up. KinoGo and Ex-FS took their lowest (864×396 and 864×486 in the films measured; now 1920×864 and 1920×1080), series on `stravers.live` 480p (now 1080p), HDRezka 360p (now 720p), and Rutube was cut to the size of the window (720p, now 1080p). Where the provider cannot adapt, two long stalls in two minutes or a start over twelve seconds lower it one step, unless the quality was chosen by hand. Streams of the extension's own player skip the low test fragment, keep more ahead (60 seconds and up to 240 where memory allows, instead of 30 and 120), and drop quality if the computer loses frames. KinoGo and Ex-FS no longer upload the film to other viewers over WebRTC or open the player's statistics sockets, and hover previews wait until 30 seconds of the film are ready.
- Search and Random each use one width for controls, results and states, 44px controls and the design system's 8px control corners; range fields, filter groups and the Rated selects had 12px. The decorative badge, the dividing line and the grey dark-theme «Поиск» button are gone; red hovers in the search history are neutral.

</details>

<details>
<summary><strong>1.5.11</strong> — a rebuilt profile, the product's own icons, the theme in one press and a secret with ears</summary>

### Features

- The product has its own icons: a whole outline with one solid part, drawn for 20px so they stay sharp at 100% display scaling. The set now covers navigation, cinema, actions, utility marks (close, check, arrows, chevrons, refresh), warnings and states, playback and volume (the buttons inside the player included), statistics, Settings sections, awards, the mini-games and the default icons of new collections; collections made earlier keep their saved icon. It is used in the header, the account menu, the theme chooser, the popup and the pages: search fields, bookmark statuses, edit and delete on cards and the film page, the Bookmarks and Downloads lists, Home sections, Random, Search, Profile, Settings, watch rooms, chess and Battleship lobbies, sign-in, empty states and poster placeholders. Icons in buttons stand on the text's centre line. «Обновить» and «Сбросить» no longer share a mark: two arrows load again, one arrow goes back. An active status has a fully solid icon, so «Смотрю» and «Просмотрено» now differ from their inactive state by shape too; a won award has a solid cup, a nomination a half one.
- Profile: a new «Статистика» tab next to «Обзор» and «Достижения» (`?tab=statistics`) holds genres with the average score, release years, favourite actors and directors, movie marathons and reactions to reviews. Reactions and marathons are read only when the tab first opens. Empty decades keep their place on the axis, and bars are proportional instead of having a minimum length that drew 1, 2 and 3 films alike.
- Profile: in «Статистика» an actor or a director opens the films behind their number: posters with scores, best first, the average, and the films with them rated below 8 as «Другие оценки». Long lists show two rows and «Показать ещё». The person's page is a link in that panel; the card itself used to lead there, where the films counted were not shown.
- Profile: «Оценки по дням» is a full-width year of rounded squares of about 16 px (they were 7 px dots). Choosing a day lists its films; buttons walk the days with ratings; the keyboard moves by day, week and month with one tab stop. Shades have fixed steps (0, 1, 2, 3–4, 5 and more), each at least 3:1 against the page in both themes, so one record day no longer fades the rest. The header says how many ratings, active days and days in a row the year had.
- Profile: the main numbers, with hours watched, stand beside the name; «Продолжить просмотр» is three cards in a row with the time left; another user's profile opens with the taste match; a profile without ratings shows one next step instead of empty sections.
- The theme is chosen in place instead of in an old dialog: three buttons in the account menu, and three cards with previews in Settings → «Основные». «Как в системе» is new: it follows Chrome's mode while the page is open. Dark stays the default.
- A guest can open Settings, and so change the theme and the language, with a button beside «Войти».
- Profile: a «Kitty» avatar frame, earned by a secret achievement in three steps: say «мяу» in a review or a comment, put a film into a collection named «Коробка», and pet the cat. A silhouette stands first in the frame picker and opens the scene, a cinema storeroom at night: the cat looks at the pointer, squeezes its eyes shut and peeks when a hand comes too soon, climbs into the box, ducks from a hurried hand and turns into the frame around your photo. The keyboard works too, a press plays a story to its end, and reduced motion is respected. Steps stay passed after the review or the collection is deleted, and the points come on top of those ranks are counted from.

### Fixes

- Profile: the score filter sits beside the list it filters (it was about 1250 px above it, so a press changed nothing on screen), says what it shows and brings a reader deep in the list back to its start.
- Profile: favourite genres no longer ask to rate films after hundreds of ratings. The helper that counted them loaded only on the profile page, so every rating made elsewhere saved an empty list. Genres are now counted from the films already loaded, and saving or deleting a rating no longer reads all of the user's ratings for it.
- Profile: «Участник с октября 2025» instead of «с октябрь 2025 г.», noun forms follow the number («24 оценки», «3 реакции»), month labels no longer overlap, portraits of actors and directors show whole, and the sections keep their order whichever answer comes first.
- One scrollbar for the whole extension, in `src/shared/styles/scrollbars.css`. Twelve stylesheets had their own, and those with `scrollbar-width: thin` or `scrollbar-color` showed the system bar with arrows.
- A theme change reaches the whole page at once. Elements used to change one after another, at six speeds from 120 to 300 ms (418 transitions on Home).
- The account menu is opaque, so posters and ratings no longer show through it, and «Выйти» and the theme can be reached with the keyboard. The theme entry no longer turns into English «Theme (Light)», and it follows a change made in another tab.
- Native parts such as select lists and autofill match the theme (`color-scheme`). Frames of other sites are kept as they were.
- The toolbar icon follows Chrome's mode instead of the extension's theme: with a light theme in dark Chrome it was black on a dark toolbar.
- Light theme: Catalog's empty and error panels are light (they were a dark grey, with text at 2.03:1), and the «Выпущен» badge on the film page is readable (it was at 2.75:1).
- New Year season: text no longer gets lost in the northern lights. The profile lies on one sheet (its numbers were at 1.8:1), empty states, cards, the search field and the Bookmarks sidebar are solid in both themes, and in the dark theme the aurora calms down as the page scrolls. Bookmarks show the sky in the light theme too, and on Bookmarks and Downloads the side art of both seasons no longer reaches the content.

### Refactor

- Icons have one source. `scripts/icon-set/` draws them into a generated block of `Icons.js` and into every `<svg data-icon>` in the markup; the inline copies in `Navigation.js` are gone, and Settings, which drew its header from those copies, loads `Icons.js`.
- Numbers on favourite posters, photos of people and plus signs on the profile are rounded squares, and so are the last 13 round containers elsewhere: icons of empty, error, approval and resume states, the chess result and upload icons, Play badges on trailers, letters of quiz answers and the add button of Random's search. Status dots, slider and switch knobs, counters and the player's progress knob followed: the only circle left in the interface is a user's avatar, besides spinners and objects inside games. The rule is written down, and `npm run test:visual-design` fails on a new circle and on a scrollbar styled outside its file.
- Removed `genreStats.js`, its test and `scripts/backfillTopGenres.js`: nothing reads `users.topGenres` any more. The end-to-end rig seeds dates and nested fields, and `specs/profile.spec.cjs` covers the profile.
- Removed the theme dialog and its editor, about 570 lines of inline styles in `Navigation.js`. The editor broke the themes it made: a copy saved unchanged got white borders and invisible muted text, and a light-based theme had almost no effect. A saved custom theme becomes its base, dark or light; its colours stay in storage, unused. `tests/themeService.test.js` covers the three choices, frames, other tabs and the move from custom themes.

### Docs

- `docs/design-system.md` describes the icon set.
- `docs/design-system.md` and `AGENTS.md` describe the corner rule and the single scrollbar.
- `docs/design-system.md` and `.agents/rules/agent.md` describe the theme choice, `color-scheme` and the toolbar icon.

</details>

<details>
<summary><strong>1.5.10</strong> — automatic updates on their own, translated Catalog, Downloads and Calendar, one rating dialog</summary>

### Fixes

- Automatic updates through MovieList Hub install on their own again, without the user opening Settings and pressing «Проверить». Three faults stacked up. Closing the update banner in the popup postpones the update for 24 hours, but an expired postponement stayed in storage and kept blocking the automatic install until an alarm cleared it. That alarm, the six-hour update check, was re-created on every service-worker start, which restarted its countdown, so with regular use it never fired. And a release already found waited for the next six-hour download before another install attempt. Now only an unexpired postponement counts and an expired one is cleared at the next check, the check alarm is created only when it is missing, and a release already found is installed at the next service-worker start. The update also no longer waits for a video in an ordinary tab such as YouTube or a music site: an update reloads only the extension and its pages, so only the extension's own playback (its player pages, which also answer for provider frames and torrents, and the radio) holds it back; the same applies to MediaPlayer Suite updates. Checked by `tests/updateService.test.js` (an expired and an active postponement, a release found before a restart, the alarm kept across restarts; the expired-postponement case fails on the old code), `tests/updateServicePlayback.test.js` and `tests/componentUpdates.test.cjs` (an ordinary tab no longer blocks, the extension's player still does); not yet observed with a real Hub install in Chrome.
- Admin: deleting a user no longer reports «Не удалось удалить пользователя» after the user was in fact deleted. The success message read the user from a field the dialog had already cleared, so the page showed the error, re-enabled the button and skipped the success notice.
- The Catalog page follows the interface language: with English selected it no longer stays Russian. Headings, tabs, sort and genre lists, filter labels, the result count caption, status, empty and error texts and their accessible labels come from a new `catalog` locale group in both languages (the Russian wording is unchanged), and an open Catalog switches language as soon as it is changed in Settings, keeping the current status and error text. `tests/catalogI18n.test.mjs` fails on hardcoded Cyrillic in the Catalog script or stylesheet, Russian markup without a `data-i18n` key, or a key missing from either language. Checked on a static local server in both languages and themes, not yet in the installed extension.
- The Calendar page follows the interface language and knows a signed-out visitor. Its title, subtitle, loading label, «Сегодня» / «Завтра», the day countdown (plural forms now come from `Intl.PluralRules`, so «через 21 день» and «in 21 days»), «Премьера фильма», the empty and error texts, and the month and weekday names come from a new `calendar` locale group or from `Intl` in the page language; months are now grouped by `YYYY-MM` instead of a Russian month name, and an open Calendar repaints when the language is changed in Settings. A signed-out visitor now sees «Войдите в аккаунт» instead of «Нет предстоящих дат. Добавьте фильмы…», the page waits for Firebase before painting a personal or guest state (the skeleton stays while auth is unresolved), and signing in or out in another tab reloads it for the new account; a load overtaken by such a change paints nothing. `CalendarService` no longer falls back to the stored `user` copy (and the background lookup that reads it) once Firebase has answered that nobody is signed in: sign-out does clear that copy, but it is written after Firebase answers, so for a moment the guest could get the previous account's list and snapshot. Checked by `tests/calendarService.test.js` (both languages, plural forms, month keys, the guest with a leftover stored account, unresolved auth, page translation keys); the page was not opened in Chrome.
- The Downloads page follows the interface language: with English selected it no longer stays Russian. The sidebar, filters, storage block, search and sort, the summary, the MediaPlayer banner, empty states, the bulk bar, card statuses, sizes and speeds (units, number and time formats), progress, buttons with their accessible labels and tooltips, the delete confirmation and every notification come from a new `downloads` locale group in both languages (the Russian wording is unchanged; plural forms come from `Intl.PluralRules`). Error texts and file names sent by MediaPlayer are still shown as they come. An open Downloads page repaints, cards included, as soon as the language is changed in Settings. `tests/downloadsI18n.test.mjs` fails on hardcoded Cyrillic in the page script or model, Russian markup without a `data-i18n` key, a key missing from either language or a placeholder that differs between them; `tests/downloadsPageBrowser.test.cjs` now also runs the page in English and switches it to Russian through `SETTINGS_UPDATED`. Checked in the Chromium fixture only, not in the installed extension with a real MediaPlayer.
- Settings and Admin report results with the shared notification (`Utils.showToast`), like the other pages, instead of toasts of their own. A failed save in Settings («Не удалось сохранить настройки») and a release-notes error used to be painted grey, the same as an ordinary message; they are now error toasts announced as alerts, and «Настройки успешно сохранены!» and the reset are success toasts. Admin's green banner and its error block for action results are replaced by success, error, warning (an invalid ID in a form, no connection, write access refused, an import with errors) and info («Очередь пуста…», nothing to publish) toasts with the same Russian texts and the same 3-second timing; the page-level block stays only for states that replace the panel: no admin rights, a session that ended, a panel that failed to open. A failed table load still shows its own state in the table. Settings now loads `Utils.js`; the old `.toast` style in `settings.css` and both page toast functions are gone, and 11 locale keys nothing read (`random.pool_marathon.state_queued`, `state_selected`, `state_watched`, `state_removed`, `current_movie`, `movie_details.back_to_search`, `select_source`, `player.quality_unavailable`, `movie_card.remove_bookmarks`, `not_available`, `bookmarks.sidebar.create_collection`) are removed from both languages. Checked by `tests/adminSettingsConfirmations.test.cjs` (every toast has a type, the error paths are errors, only four page-level errors are left), the motion smokes (which now time the shared toast) and the settings e2e spec; Admin was not run against real Firebase.

### Refactor

- Admin and Settings confirmations now use the shared confirmation dialog, like Ratings, Downloads, Random and the film page. In Admin that covers deleting a user, deleting the selected films and revoking an API key: the same Russian texts (the user's name, e-mail and what will be deleted are now lines of the message), focus starts on «Отмена», Escape and a click outside cancel, and focus returns to the button that opened it. The dialog closes on confirm and the row or «Удалить» button shows «Удаление...» while the request runs; errors are shown as error notifications. In Settings the «Сейчас идёт воспроизведение» prompt before an update and removing a Jackett indexer moved over. The Admin «Удалить оценку?» dialog had been unreachable since the ratings table was replaced and is removed with its styles. The unsaved-changes prompt stays Settings' own (its two answers both leave the page, so Escape would have no safe meaning), as do the Jackett add and settings dialogs, which are forms. Checked by `tests/adminSettingsConfirmations.test.cjs` (texts, cancel, Escape, confirm, busy and error paths in jsdom) and the updated admin and modal contract tests; the Admin flows were not run against real Firebase.
- Search no longer carries a second, unreachable copy of the film page. Results open Movie Details, but Search still had its own film card (the `?sourceUrl=` route from the old ex-fs flow, which nothing linked to any more), its own player with a source picker, a film dialog nobody opened, reviews with reactions and frames under that card, and the parser and player scripts they needed: about 1,850 lines of `search.js`, both dialogs in `search.html`, the rules in `search.css` only that view used (none that Ratings and Collection, which load the same file, still use) and 13 locale keys only it read. A legacy `?sourceUrl=` link now drops the parameter and shows the plain search page (or runs the query it carried); `?movieId=`, `?query=` and `?type=` behave as before. Search no longer loads the parser chain, the HLS player, PlayerSurface, ProgressService, comment reactions or the image lightbox. Checked by `npm run lint`, `npm run test:visual-design` and the Search tests (`tests/searchNavigationControls.test.cjs` now also covers the `?sourceUrl=` fallback and keeps the removed pieces from coming back); the page was not opened in Chrome.
- A custom collection now has one place: Bookmarks. The separate collection page, reachable only through old `ratings.html?collection=` links, showed only the films you had rated, and its «Редактировать» button did nothing. Its old links (`collection/collection.html?id=` and `ratings.html?collection=`) now open the collection in Bookmarks (`bookmarks.html?filter=collection:<id>`) without staying in the history, and the page's own header, filters, delete dialog and `collection.css` are gone. Deleting a collection goes through the shared confirmation dialog, as it already did in Bookmarks. An empty collection in Bookmarks now says «В коллекции пока нет фильмов» instead of «Закладок нет». Signing out on Bookmarks now shows «Для просмотра закладок необходимо войти в аккаунт.» in place of the list and clears the collections from the sidebar; before, the page had nowhere to show that message, so the old account's collection stayed on screen. Collection names in the Bookmarks sidebar are escaped. Checked by `tests/collectionPageState.test.cjs` (redirects, delete through `ConfirmDialog`), `tests/ratingsMyRatingAndUrl.test.mjs` and `npm run test:e2e -- list-pages` (8 of 8: old links, Back, sign-out, Escape and confirm in the delete dialog, screenshots in both themes); not checked in the owner's Chrome.
- Removed about 480 lines of JavaScript methods nothing called: the inline-styled profile pop-up in `Navigation.js` (the profile has its own page), five Admin helpers (per-film «Обновить инфо», the user filter fill, the load progress bar, the sync indicator and the «Данные обновлены» badge) together with their hidden markup and styles, Search's old watchlist toggle and two wrappers, four popup fade helpers and `openMovieDetails`, `MovieCard.createSearchCard` and the `showRemoveFromCollection` option left from the collection page, and one dead method each in Random, Person, Home and PlayerSurface. Nothing visible changes. Checked by `npm run lint`, `npm test` and `npm run test:visual-design`; the pages were not opened in Chrome.
- Rating a film is now one dialog, on the film page and on Ratings. «Изменить оценку» on a Ratings card used to open a second dialog with a 1–10 slider and a comment only: no review, no poster, no franchise icons. Both pages now open the film page's dialog, moved into the shared `src/shared/components/RatingDialog.js` and `src/shared/styles/rating-dialog.css`: stars or the franchise icons, the status line (now with the score's word from the old slider, «Ваша оценка: 8/10 — Очень хорошо»), the short comment and the review with their counters, the spoiler button, the 5000-character check, Escape, Tab kept inside and focus return, the lock until the current rating is read and during a write. On Ratings the stored review is now shown and kept, a comment-only edit patches only the text and keeps the card in place, the card still updates at once and only that card rolls back if the write fails, and series keep the link to their episode scores. With the text section open the poster no longer shrinks to nothing (the review squeezed it on the film page too). Removed: the slider dialog's markup, styles and locale keys, the rating-dialog rules left in `search.css`, nine methods nothing called in `movie-details.js` (the old custom player buttons, the Seasonvar player, cached player reuse, `loadSeasons`, the instant cache load, `showFrameAtIndex`, `loadTrailer`, `openTrailerModal`, `openYouTubeModal`) and `closeDropdown` in `ratings.js`. Checked by the new `tests/ratingDialog.test.cjs` (jsdom: read lock, stale and late replies, keyboard, validation, write lock, which RatingService call a save becomes), `tests/ratingsDialogBrowser.cjs` (the real Ratings page in Chromium, both themes: stars, word, review, Escape, Tab, backdrop, save, comment-only patch, series link, Dune icons), the updated film page and Ratings tests, `npm run lint`, `npm run test:visual-design` and `npm run test:e2e -- rating-open rating-save home-to-rating` (10 of 10, the film page dialog matches its saved screenshots in both themes); not checked in the owner's Chrome.
- Card menu quick actions («В избранное», «Смотрю», «Просмотрено», «Буду смотреть» and the collection items) now run through one shared handler, `src/shared/components/MovieCardActions.js`, on Search, Ratings and Bookmarks instead of three copies (about 600 lines) that each behaved a little differently. Everywhere a film now has one status: the item that is on removes the bookmark and another one switches it. The card changes at once, all four items stay in step, and a failed write puts the card back with «Не удалось обновить статус». A guest gets «Войдите в систему», favorites keep their 50-film limit, a second press during a write is ignored, the counters in the navigation refresh, and the messages are the same localized texts on every page. Before, Search repainted only the pressed item (two statuses could look on), painted labels in English after loading, and never changed the grey highlight. Bookmarks showed «Status updated to plan to watch» and skipped the favorites limit. Search and Bookmarks reacted to `mousedown`, so the menu could not be used from the keyboard. Checking a collection with a picture icon removed the icon and said «Удалено из коллекции» while adding the film. Removing a bookmark in Bookmarks emptied the page's own list, so its counters dropped to zero until a reload. Bookmarks still asks before removing a bookmark and fades the card out of a list it no longer belongs to. A collection opened from an old link or the address now shows its name in the title instead of «Collection» or «Все закладки». `MovieCard.js` draws and repaints the status and collection items from one place, collection names in the menu are escaped, and the status messages moved from `ratings.toast.*` to `movie_card.toast.*`. Checked by the new `tests/movieCardActions.test.cjs` (jsdom), `npm run lint`, `npm test` (with `test:visual-design`) and `npm run test:e2e -- list-pages home-to-rating` (12 of 12, with a new Bookmarks case in both themes: switch status, check a collection, counters, remove through the confirmation, Firestore checked). Search and Ratings ran only in jsdom, not in the browser rig, and nothing was checked in the owner's Chrome.

</details>

<details>
<summary><strong>1.5.9</strong> — Random page modes, an announce stamp scene and square icon buttons</summary>

### Features

- Film page: announcing a screening is now a scene in which the owner stamps the poster by hand. After «Запланировать» the announce form fades behind a dark stage and the poster lies on a graphite desk. A real 3D stamp (WebGL with three.js: an obsidian lacquered body and turned handle, a zinc collar, a zinc cap engraved with the extension's clapperboard, «ПОКАЗ» inlaid on top, studio light and soft shadows) falls onto it from above; its shadow comes first and tightens as it lands, and the date rollers in its front window spin to the chosen day, month, year and time. Then it hovers and follows the mouse, leaning with the motion as if carried by a hand, with a dashed outline of the ticket on the poster where the ink will land. The mouse wheel turns it (Shift turns finely, up to 45° either way), a click, «Поставить штамп» or Enter slams it down there; arrows move it and Q/E turn it from the keyboard, on any layout. It winds up, hits with a squash and a jolt of the camera, lifts away, and the camera rises straight above the poster. The ink is now a cinema ticket: the clapperboard, the label, the date large with the year under it, and «НАЧАЛО» with the time on the tear-off stub, in heavy opaque lines with only a light speckle and wobble, on a soft halo of its own shape (white under dark ink, near-black under white ink, `inkBacking` in the settings), so it reads even on the busiest posters; long labels shrink to fit. The ink colour follows the poster: red stays where it reads, and where the ticket would lie on red, orange or a busy patch (a red title, a sign) the stamp takes dark blue, black or white, whichever stands out most under it; the outline shows the colour while aiming, the rubber of the stamp takes it, and C or a right click switches it by hand. The scene ends on the stamped poster as a JPEG (the poster's shape, 1280 px on the long side, at most 3 MB) rendered from the place and angle the owner chose, which is exactly the image sent to the bot as `stampImage`; the last 3D frame matches it pixel for pixel, so the switch does not jump. The panel floats over the bottom of the stage and says what to do and whether it was scheduled; a failed send keeps the image and offers «Повторить». Escape or the close button stops the scene at any moment, before the strike nothing is sent and the form stays open; after a successful send closing it also closes the form. A poster that cannot be loaded is replaced by a neutral card with the title and year. With reduced motion, without WebGL or if the 3D scene cannot start, the same aiming works on the flat poster and the ink fades in. three.js loads only when an announcement plays. Label, ink colour, starting angle range and position, size, camera tilt and turn, every timing, the strength of the hit, a short thud (off by default) and skipping the animation are one settings object (`DEFAULT_ANNOUNCE_STAMP_SETTINGS` in `src/pages/movie-details/announce-stamp/`) with no settings UI yet. Checked by `npm run lint`, `npm run build`, `npm run test:visual-design`, `npm run test:announce-stamp` (impression, settings, timeline and poses, aiming limits, ink choice, the stage's three.js imports in the vendored bundle, payload guard) and `npm run test:e2e -- announce-stamp` (the scene from the real announce modal in the built extension: nothing sent while aiming, the JPEG in the message, Escape while aiming, a refused send and its retry, keyboard aiming and the ink switch on the flat poster with reduced motion; the bot's answer is stubbed). The ink choice and legibility were checked on three of the owner's posters where the old red ink was lost. Frames of the 3D scene (fall, aim at the poster's corners, strike, lift, final view) and the flat aiming were looked at in Chromium from the source files with a real Kinopoisk poster, and the final frame was measured against the JPEG's place; not yet seen in the owner's Chrome, the thud was not heard, and no real announcement was posted.
- Telegram bot: an announcement can carry the poster with the screening stamp already drawn on it. `SCHEDULE_ANNOUNCE` forwards an optional `stampImage` (`{ data: base64 without a data: prefix, contentType: 'image/jpeg' | 'image/png' }`) to the bot, which posts it with the usual caption instead of downloading the poster. The image must decode, be non-empty, at most 3 MB and match its type by its first bytes; otherwise the bot answers 400 with a Russian error and posts nothing. If Telegram rejects the image, the downloaded poster is tried, then text, as before; without the field nothing changes. The local bot server (`telegram-bot/index.js`) now refuses bodies over 4.5 MB, the Vercel limit, and malformed JSON with 400. Checked by `npm test` in `telegram-bot` (21 of 21, seven new) and `npm run lint`; the Vercel function `api/schedule.js` is not deployed yet and no real post was made.
- Random page: «Подбор», «Пул» and «Марафон» are now three modes switched by tabs at the top of the page instead of a filter page with the pool and the marathon in pop-up dialogs. Pick keeps the filters and the result card; Pool gets the whole page, with the search, «Крутить из пула» (now enabled from one movie), the list in a grid with each movie's day bonus and chance, an empty state that leads back to Pick, and a note on how the wheel works; Marathon shows a round card with the stage track (Сбор → Марафон → Завершён) and your count, a «Колесо выбрало» card with the picked movie or «Колесо ждёт броска» with the movies left, and the list grouped into «В колесе», «Просмотрены» and «Убраны»: each movie is still drawn by its own spin, so nothing is numbered as a queue, and search shows only while movies are collected. The pool count sits on its tab and a dot marks a collecting or running round. The mode is kept in the address (`#pick`, `#pool`, `#marathon`) and remembered on the device, so the page reopens where you left it; `R` rolls again only in Pick. Controls in one row now share a height: the filter reset and its chevron, and the pool search and the roll button; the Pick result card is as wide as the settings card, and a marathon poster that fails to load leaves an empty slot instead of its alt text. Checked by the updated unit tests and a new e2e spec (`tests/e2e/specs/random-modes.spec.cjs`, Chromium, both themes: tabs, hash and memory, row heights, the marathon from a seeded Firestore round); phone width and the owner's own browser were not checked.

### Fixes

- Every icon button now has the same rounded-square corners as the rest of the controls; eighteen were still circles left from the old style: the close buttons of the announce stamp scene, the achievement dialog, the favourite-film picker, the rating dialog (it overrode the shared close button) and the minimized player dock, the New Year gift card's close, the reload and pool buttons and the pool's remove on Random, the comment reaction button, «continue watching», remove-photo on the profile and in the report form, remove-from-favourites, clear search, the radio button in the navigation and the player's big Play button; a filter chip's tiny remove cross takes the small radius. Circles stay for avatars, dots and spinners. `npm run test:visual-design` now fails on a control with a circular radius, and the design system says so.

### Docs

- Agent instructions: `.agents/rules/agent.md` is cut from about 189,000 to 46,000 characters and now fits one read; before, a read returned only lines 1–173 of 572 and never reached the `## Agent Rules` invariants. It keeps ownership, invariants and pitfalls grouped by subsystem, drops walkthroughs of the code, phase histories and deployment dates, and corrects what the code had outgrown: the Ratings "sphere" view it described is gone, reliable progress comes from Seasonvar, HDRezka, AnimeGo and torrents rather than Seasonvar alone, Home runs the TMDB-only path, and the root `icons/` folder no longer exists. `AGENTS.md` no longer sends every task to read the whole reference, only the sections it needs, and gives the exact checks (one test file, Functions, the native host's `Updater.Tests`, the Telegram bot, the e2e rig's needs) and the pitfalls: `npm run dev` never exits, Chrome loads the extension from the repository root, new Markdown files are ignored by git, and a `CLAUDE.md` would stop Claude Code from reading `AGENTS.md`; rules the global agent instructions already give were dropped. The outdated `docs/AGENT.md` is marked as superseded. Written to the current Claude Code and Codex guidance on instruction files; every path and identifier in the new `agent.md` was checked against the code, but whether a fresh session behaves better has not been observed yet.

</details>

<details>
<summary><strong>1.5.8</strong> — Salvo, every award a film has, a new person page and full series casts</summary>

### Features

- The film page's Awards tab shows every ceremony Kinopoisk lists, not only the Oscar and the Golden Globe: BAFTA, Cannes, Venice, Berlin, the Emmy, SAG, César, Goya, Saturn, the Nika, the Golden Eagle, MTV, the Golden Raspberry and the rest. Each ceremony and year is one card with a neutral emblem (a statuette, a globe, a mask, a laurel for festivals, a trophy for the others) and its count of wins and nominations; wins come first, and a category names the people it went to, as links to their pages, straight from the film's awards page. For a lost nomination the category's winner («Победитель категории: …») is read from the ceremony page only when its card scrolls into view, because each such page is about 2 MB. Above the cards a line sums up the wins, nominations and ceremonies; past eight rows the rest folds behind «Показать остальные». A win and a nomination differ by their word, a filled or an outlined trophy and the weight of the text, not by gold. Awards kept from the old parser are read again once on the next visit. The source is the same Kinopoisk page as before: the parser used to drop everything but the two ceremonies.
- The person page is redesigned and shows the person's awards. The header is a flat card with the portrait, the name, the professions as one line of text instead of chips, the dates written out with the age in proper Russian forms («11 ноября 1974 · 52 года», «в возрасте 90 лет» for a date of death), the birthplace, and a link with the totals («15 побед · 62 номинации») that leads to the new Awards section. The sections now run biography, «Известен по», awards, filmography and facts last, and the biography and facts keep a readable line length. The Awards section has a card per ceremony (the Oscar, the Golden Globe and BAFTA first) with the year, the category, the film as a link and the result on every row, all on one line on a wide screen. A Kinopoisk person's awards come from their Kinopoisk awards page and are kept for a week; a TMDB person gets them only when the Kinopoisk person found by name has the same birthday, so a namesake's awards are never shown.
- The person page's filmography is finished. One role shows at a time under tabs with counts («Актёрские работы 87 · Режиссура 2 · Продюсирование 10 · Собственной персоной 165»), and the page opens on the role the person is known for (TMDB's department, or the first Kinopoisk profession), so a director's page starts on directing. The media choices count that role's titles and an empty one is disabled; a sort menu orders them newest or oldest first, by rating (TMDB's weighted toward the average for few votes, so three votes of 9.8 do not beat thousands of 8.7) or by popularity, and the choice is remembered. Newest first puts TMDB titles without a date, which are in production, at the top. Every card names the character or the precise job («Исполнительный продюсер», «Роман»: TMDB's jobs are translated), the episodes of a series («8 эпизодов») and «Анонс» beside the year of a title not out yet, and several credits of one title are one card with all its characters or jobs. Talk shows, ceremonies and documentaries in which the person plays themselves (TMDB's «Self», Kinopoisk's «cameo», archive footage, their own name as the character) moved from the roles to «Собственной персоной» and no longer lead «Известен по». «Показать ещё» adds four whole rows, however many columns fit, and moves keyboard focus to the first new card once the last ones show. A Kinopoisk person's films get the year and type the API leaves out: the person's own Kinopoisk page gives them for its first 50 films, and the film pages already read for posters give the rest, so these pages sort by date and their «Сериалы» filter is no longer empty. Posters are read newest first, and one cached before shows at once. «Известен по» keeps its cards at one height, so a series' episode line no longer makes its card taller than the rest. In the Russian interface a character Kinopoisk writes in Cyrillic replaces TMDB's Latin spelling («Вениамин Рубинштейн», not «Veniamin Rubenstein»), on the person page from the person's Kinopoisk page and on the film page from Kinopoisk's cast. Both providers keep a foreign film's characters in their original spelling («Patrick Jane»); those are translated on the device, as the next entry describes. Person pages are cached under a new key (`person_details_v3_*`), and the old entries are removed on the first visit.
- Character names in Russian by themselves. A foreign film's characters keep their original spelling on TMDB and Kinopoisk, so in the Russian interface the person page's role lines and the film page's Actors tab show them translated on the device by Chrome's built-in Translator API (desktop Chrome 138 or later), with no button. The Latin names and Latin notes in parentheses are translated («Грейс Ригсби (Ван Пелт)»), Cyrillic notes such as «(озвучка)» stay, and the original shows in the tooltip; the film page now shows TMDB's «(voice)», «(uncredited)» and «(archive footage)» in the person page's words. With the English–Russian model on the device, names switch as the page opens. Otherwise Chrome downloads the model once, and only after an interaction: a second after the first click or key press on such a page, because starting the download uses up the click's activation and the page's own action needs it first; the names switch when the model is ready. Translations are kept in `chrome.storage.local` (up to 3,000 names) and show at once on later pages, even before the model. The English interface keeps the original names.
- Salvo («Залп»), a turn-based artillery game, on its own full-tab page opened from a new full-row card at the end of the mini-games menu. Teams take turns on generated islands (meadows, canyon, glacier, or a volcano over lava) that every explosion carves: walk, jump, aim, hold Space for power and pick one of eleven weapons (rocket, grenade with a 1–5 s fuse, cluster grenade, shotgun with two shots, homing missile, air strike, dynamite, mine, sledgehammer, teleport, skip turn). Wind changes every turn, supply crates bring health or weapons, a fall hurts, the water drowns, and from round eight it rises every round. The computer plays at three levels («Новобранец», «Сержант», «Снайпер»): before it aims it simulates hundreds of real shots with the game's own physics and scores the damage to enemies against harm to its own team. Solo, you lead one fighter of two to four teams of two to five, and the computer plays your teammates and every opponent; a corner button speeds their turns up threefold, and if your fighter falls the team fights on without you. Online, other extension users join a battle by its code, from the list of open battles or by a `?game=CODE` link, and the host starts it: every player leads one fighter, four, six or eight players split into two equal teams, two play one on one, and an odd number plays everyone for themselves. The active player's controls are streamed tick by tick (120 per second) through the new `zalp` Cloud Function, and the other pages replay them with the same engine about a second behind; each turn ends with its resulting state, which every page checks against its own and applies, and a page that came out different or missed a turn is rebuilt from the seed, every crater and that state. A player who does not finish a turn within 90 seconds is skipped by the others, and two skipped turns in a row count as leaving. The game for two at one screen is gone. Everything works from the keyboard: the arrows move through the arsenal and Enter or Space takes a weapon without also firing it, T opens a sight for the air strike, teleport and homing missile, Shift with the arrows moves the camera, + and − zoom, M turns the sound off and B speeds up the bots; the full list is in the menu and in the pause card. Online, a page reloaded in the middle of its own turn replays what the server already holds and plays on from there, failed sends back off and stop when the server refuses them, the server checks every turn's result against the previous one (no revived or over-healed fighters, only known crates, teams and weapons, a matching crater count) and freezes each turn's departures, a stalled player shows a countdown to the skip, a fighter that drowns no longer sinks out of the allowed range, and a teleport into rock shows a message instead of stopping the page. Checked by `npm run lint`, `npm run build`, `npm run test:visual-design` and `npm run test:zalp` (its replay test records a turn on one game and replays it on another to the same terrain, byte for byte, and the same state), by `npm run test:e2e -- zalp` (two Chromium profiles on the emulators with the real function and rules: a room, two turns played and replayed alike, then one player gives up and the other wins), and in Chromium with the extension loaded from the repository (the menu card, solo with one fighter and bots, full screen, both themes, English and Russian). The `zalp` function and the Firestore rules were deployed on 2026-11-19 and the function again after the audit fixes, which `npm run test:zalp` and `npm run test:e2e -- zalp` passed again; the keyboard arsenal with a held Space, the T sight for a teleport, M and B, the pause controls and a guest's invite link were checked in Chromium with the extension. The live function refuses a request without a token and one from another origin. Not yet tried in the owner's Chrome, and online play not yet between two real accounts. «В бой!» switches the tab to full screen, the corner button or F toggles it, and leaving full screen pauses the round. The scene, fighters and sounds are drawn and synthesized in code with WebGL 2 and Web Audio, with no images or libraries; the menus and the HUD use the neutral theme tokens in both themes, every string exists in English and Russian, and the menu choices and the sound setting are remembered.

### Fixes

- Film page: an actor whose page lists a title was missing from that title's cast. The Actors tab kept the first 30 actors, and a series listed only the cast of its latest season, all TMDB's `credits` holds: Ray Fisher was not in the cast of «Настоящий детектив». A series now lists the cast of every season from TMDB's `aggregate_credits`, most episodes first, with each actor's episodes on the card; up to 150 actors are kept, and the Kinopoisk actors TMDB lacks follow its billing (matched by Kinopoisk ID, Latin name and a transliteration key, so «Константин Хабенский» and "Konstantin Khabenskiy" stay one person). A film cached with the old cast, locally or in the shared cache, is aggregated again once when it opens, instead of keeping six actors of «Менталист» for up to a day; the Actors tab redraws when the fresh cast arrives, and actor ages are read for the cards on screen only, so a cast of 150 still costs one batched request per opening.
- Person page: a Russian person with a TMDB page was not found on Kinopoisk. The search used TMDB's Latin name («Konstantin Khabensky»), which did not match Kinopoisk's spelling, so the first person in the results was taken and then rejected by the birthday check: no awards, no Kinopoisk titles from the person's page, and only 40 titles mapped by search. A Cyrillic name from TMDB's other names now leads the search.
- Person page: a TMDB credit takes a Kinopoisk film by its title alone only when the Kinopoisk person found by name has the same birthday and one side has no year; otherwise title and year (±1) must agree, and a film never matches a series. A namesake's film of the same name could open from the filmography before.
- Person page: the active «Все» filter of the filmography was invisible in the dark theme, dark text on a dark button, because the page's own white skin lost to the shared filter style. The filters now use the shared look alone.
- Person page: Kinopoisk's grey «no poster» picture with a letter K no longer fills the filmography with bright tiles in the dark theme. Kinopoisk gives one such picture to every film without a poster (46 of DiCaprio's), so a picture shared by three or more different films now gets the page's neutral placeholder.
- Home: a guest's invitation stacks its button under the text in a 639px window at 125% display scaling. Such a window is a fraction of a pixel wider than 639px (799 device pixels make 639.2px; the test read 633.6px without the scrollbar), which the old `max-width: 639px` query did not match, so the card kept its row; it now uses `width < 640px`. The spec now prints the width media queries see. This spec was the only one that failed in `npm run test:e2e:headed` on 2026-11-07.
- Player: a source that starts after its 5-second readiness timeout is ready after all. The lifecycle stopped watching a video or frame once it called it unavailable, so a slow stream that began to play a few seconds later kept «Источник недоступен или не ответил вовремя» over the picture, and 12 seconds later the grace fallback replaced it with another source. The watcher now keeps listening after the timeout and reports a late start as ready, which removes the overlay and stops that fallback. This was the cause of one of the occasional `tests/hdrezkaProviderBrowser.cjs` failures under load, whose stub also counted the 12-second wait as a fallback.
- The changes above were checked by `npm test`, `npm run lint`, `npm run build` and `npm run test:visual-design`; by the updated `tests/awardsCategoryWinner.test.js` (every ceremony, people, films, the person cache), `tests/movieDetailsCreditsUI.test.js`, `tests/personDetailsUI.test.js`, `tests/personDetailsData.test.js` and `tests/playerLifecycle.test.js`; by `npm run test:e2e:headed -- home-guest-card` at 125% scaling (2 of 2, 0 of 2 before the fix) and headless (2 of 2); by a copy of the HDRezka test with the first segments delayed by 6.5 s, which kept the overlay over a playing video before the fix and passes after it, and by 12 runs of the real test in 3 parallel copies (1 failure, of a new kind: see `docs/TASKS.md`). In the owner's Chrome, Interstellar and Oppenheimer showed every ceremony with the people as links, «Показать остальные» folded and unfolded, and DiCaprio's page showed the new header, 77 awards and the placeholders, in both themes and at 390px. Not seen there: a category winner filling in, because the test window was behind other windows and drew no frames; the lookup itself answered in the page (2.2 s), and the in-view loading is covered by the unit test.
- The filmography and cast changes were checked by `npm run lint`, `npm run build` and every command of `npm test` and its `pretest` run one by one: 164 of 166 passed; `tests/animegoSeasonMatching.test.cjs` read the old TMDB request line and was updated, and `tests/hdrezkaProviderBrowser.cjs` failed in its two known ways while the machine was loaded and passed when run alone. New and updated tests cover them in `tests/personDetailsUI.test.js`, `tests/personDetailsData.test.js`, `tests/personDetailsProgressive.test.js` (the tabs, filters, paging and sorting in a DOM), `tests/kinopoiskPersonHtmlParser.test.js`, `tests/creditsNormalization.test.js`, `tests/movieDetailsCreditsUI.test.js` and `tests/movieDetailsLoadingReliability.test.cjs`. In the owner's Chrome, Ray Fisher's page (`tmdb:1313559`) and Matthew McConaughey's (`kp:797`) were seen in both themes and at 390px without console errors, and «Настоящий детектив» listed 150 actors of every season, Ray Fisher among them as Henry Hays, 8 episodes, linked to his page. Simon Baker's «Известен по» cards measured one height (355 px) in both themes, and Konstantin Khabensky's page (`tmdb:23440`) found his Kinopoisk page and showed Kinopoisk's Cyrillic characters for his Russian titles. «Ночной дозор» still shows TMDB's «Anton Gorodetsky»: it is beyond the 48 titles his Kinopoisk page lists, and its Kinopoisk record names no characters, so the film page's Cyrillic characters were checked by unit tests only.
- The automatic character name translation, the film page's notes and the cast rebuild were checked by `npm run lint`, `npm run build` and every command of `npm test` and its `pretest` run one by one on the final code: 166 of 166 passed. `tests/personDetailsProgressive.test.js` covers the wait for an interaction, an activation the page used up, kept translations before the model, `available` and `downloading` without a click, failed starts, Latin notes, a replaced render and the English interface; `tests/movieDetailsLoadingReliability.test.cjs` the Actors tab; `tests/movieDetailsCreditsUI.test.js` TMDB's notes; `tests/mediaAggregatorService.test.js` an old cast rebuilt once and a newer one left alone. In the owner's Chrome, with the English–Russian model already on the device and no click on the page, Simon Baker's page and «Менталист» showed their characters in Russian with the originals in the tooltips, all 150 of the series' cast among them. «Менталист», cached 13 hours earlier with 6 actors, was rebuilt once with 150 actors of every season and stayed as it was on the next opening. The download of a missing model after a first click was not checked live, since the model was already there.

### Docs

- `docs/TASKS.md` drops the finished awards, person page and Home guest card tasks, narrows the HDRezka test task to what is still unexplained, and adds two findings: the film page is wider than a 390px window, and a Kinopoisk person's filmography has no years. `docs/design-system.md` names the owner of the awards look, how awards show a win without colour, and writes new breakpoint splits as ranges.
- `.agents/rules/agent.md` describes the Salvo page and its engine modules, and `docs/design-system.md` lists its scene and team colours as a game exception next to neutral chrome.
- `.agents/rules/agent.md` describes the filmography's role tabs, sorting, paging and credit lines, the «self» category, Kinopoisk years and types, the cast of 150 with every season of a series, Kinopoisk's Cyrillic characters and `CharacterNameTranslator`; `docs/TASKS.md` narrows the Kinopoisk years finding to what remains: past the first 50, a prolific person's films get their year over several visits.

</details>

<details>
<summary><strong>1.5.7</strong> — 3D chess, Battleship against the computer, and series that resume where you stopped</summary>

### Features

- Chess («Шахматы») in 3D, on its own page opened from a new card in the mini-games menu. The board and pieces are real WebGL geometry on three.js, like the Rubik's Cube: turned Staunton-style pieces with shadows and reflections, stone tiles with gaps between them, captured pieces set down on the table beside the board. Move by dragging or by two clicks; legal moves are marked, the last move and a check are lit, the camera orbits, flips, zooms and switches to a top view, the arrow keys and Enter play from the keyboard, and the move list replays earlier positions. A browser without WebGL gets a flat board with the same controls. Against the bot: six levels from «Новичок» to «Мастер» (an alpha-beta engine in a Web Worker with a small opening book; the weaker levels choose with noise and make human-sized mistakes), either colour, takebacks, a hint drawn as an arrow, the game saved after every move so it can be continued later, and a record per level. Online, between extension users: an open game, a private game by code or link, or a challenge by name; 3 + 2, 5 + 3, 10 + 5, 15 + 10 or no clock (a day per move), draw offers, resignation, an abort before the first moves, a rematch with colours swapped, Elo ratings with recent results, and notices on other pages for a challenge, an accepted game, your move and a draw offer. The new `chess` Cloud Function replays and checks every move on the same rules file the page uses (`functions/chessRules.js` is a byte-for-byte copy) and runs the clocks on server time; the Firestore rules let players only read. Checked by `npm run test:chess` (perft against the reference counts, rules, bot, function, client) and by two browsers against the Firebase emulators with the real handler and rules (`npm run test:e2e -- chess`); the bot game was also played in the built extension on the 3D board, the flat board, both themes and a phone width. The Firestore rules and the `chess` function were deployed to `movielistdb-13208` on 2026-11-18: the published rules were read back and match the project file, and the live function answers CORS, foreign origins, wrong methods and missing or invalid sign-in as tested; no game between two real accounts has been played yet.
- Battleship («Морской бой») in 3D. Both boards are WebGL scenes on the same three.js subset as chess and the Rubik's Cube: moving water in a graphite frame with the coordinates engraved on it and the grid drawn on the waves, and a warship for every length (a patrol boat, a destroyer, a cruiser and a battleship with turrets, funnels and bridges) riding the swell. A miss throws up a splash and leaves a white dot; a hit explodes and leaves a red cross that burns until the ship is sunk; a sunk ship lists and settles as a dark wreck, and the opponent's ships appear where they went down. The board you shoot at shows a sight over the cell under the pointer and a pulsing one while the shot is on its way; during placement the ship in hand hovers over its cells as a white ghost, or a red hatched one where it may not go; at the end the opponent's surviving ships are shown as translucent hulls. A new button above the boards switches to a top view, and the choice is remembered. Clicks, drags, right clicks, R and the keyboard work as before, and a bracket cursor marks the cell the arrow keys are on; the grid stays in the page, invisible, for the keyboard and screen readers. Calm water redraws at about 30 frames a second and stops while a board is off screen; with reduced motion the water is still and a shot only flashes a ring. Without WebGL, or after the browser drops the WebGL context, the game goes on with the flat boards. `libs/three.games.min.js` gained two exports for it (`AdditiveBlending`, `RepeatWrapping`). Checked by `npm test`, with the new `tests/battleshipBoardRenderer.test.mjs` in `npm run test:battleship` (board coordinates, the ship models, the swell shared by water and hulls, and the flat fallback without WebGL), by `npm run lint`, and by the two-browser `npm run test:e2e -- battleship` on the emulators, which now places the fleet by clicks and a drag and fires every shot on the WebGL boards of the built extension; its screenshots were looked at in both themes and at 400px wide. Not yet played between two real accounts or in the owner's Chrome.
- Battleship against the computer. A new «С компьютером» panel at the top of the Battleship lobby (the mini-games menu card now reads «С компьютером или онлайн, в 3D») starts a game in the browser, with no server and no account, so guests get the lobby too (the online panels are replaced by a sign-in note, and a link to an online game asks them to sign in). Three levels: «Юнга» shoots at random and only now and then follows up a hit; «Капитан» finishes a damaged ship along its line and searches the sea every other cell; «Адмирал» counts every way your remaining ships can still lie and fires where most of them overlap. The game uses the same screen as an online one (placement, 3D boards, sounds, the turn banner), with the level in place of the game code, no idle timers and «Ещё партия» at the end; the computer places its fleet at random and shoots after a short pause, again after each hit. The game is saved in `chrome.storage.local` after every shot, so a reload or a trip to the lobby continues it («Незаконченная партия» · «Продолжить»), and each level keeps a record of wins and losses; resigning counts as a loss, leaving before the battle does not. Checked by the new `tests/battleshipBot.test.mjs` in `npm run test:battleship` (legal shots only, finishing a damaged ship, 40 simulated games per level: about 61 shots for «Юнга», 58 for «Капитан» and 56 for «Адмирал» to sink a whole fleet; the local game, its save, resignation and the pause while no screen is open), by `npm test` and `npm run lint`, and by a new e2e test in which a guest plays the «Адмирал» to a win on the WebGL boards of the built extension, reloads, starts another game and continues it from the lobby. Not yet played in the owner's Chrome.
- Rating icons for four more franchises. In the film page's rating dialog, films of «Железный человек», «Мстители», «Супермен» and «Дюна» are rated with their own pictures instead of stars, as Spider-Man and Star Wars already were, each with an unselected and a selected look: an arc reactor that lights up cyan, a steel gauntlet that turns gold with six coloured stones, grey crystals that glow green as kryptonite, and a sand worm that takes on desert colours. The pictures are drawn for the extension and copy no logo. All four are 32px and shrink with a narrow dialog down to 20px, so the ten stay in one row; they were drawn to read at 16–20px in both themes. Films are recognised by their Russian and English titles: «Мстители: Финал», «Дети Дюны», «Возвращение Супермена», «Человек из стали» and «Железный человек 3» get the new icons, while «Неуловимые мстители», «Токийские мстители», the 1998 «Мстители», «Тэцуо: Железный человек», «Суперменеджер» and «Дюнкерк» keep the stars. Checked by the new `tests/franchiseRatingThemes.test.mjs` (part of `npm test`) and by screenshots of the dialog in the built page with its real styles, in both themes at 1280px and 375px wide; not yet opened in the owner's Chrome.

### Fixes

- Star Wars light swords no longer replace the stars on films whose titles only contain «андор» or «bad batch»: «Ящик Пандоры», «Пандорум» and the 2016 film «Плохая партия» (The Bad Batch) are rated with stars again, while «Андор» and «Звёздные войны: Бракованная партия» keep the swords.
- Player: the episode arrows in the player's own control bar now match the ones in its header. The page tells the player whether the title and source can change the episode and whether there is a previous or a next one, and the player hides or disables its arrows to match. Before, the dock's `display: grid !important` kept both arrows on screen on every film and on Rutube, where they did nothing; «back» on the first episode looked active on every source; and on Seasonvar neither arrow changed the episode (they pressed a list entry that has only an address) while still reporting progress and a watched mark for the episode they named. Seasonvar's arrows now ask the page for the episode, as AnimeGo's do. A disabled arrow in that bar now also looks disabled, with the header's dashed frame, a dimmed icon and no hover highlight: the bar's own `!important` colours had kept «back» on the first episode looking and lighting up like a live button.
- Player: a click on the picture pauses and resumes on every source. Only Ex-FS's own player did this; on KinoGo series, Seasonvar, Rutube, HDRezka and AnimeGo only the centre and bottom-left buttons paused. Where the provider's player already toggles on the click, the extension does not toggle it back, and in a broadcast the channel keeps play/pause.
- Player: switching to Ex-FS keeps the chosen episode. Ex-FS reopens the episode this browser last watched on its site, while the page sent its frame no episode for S1E1, assuming every frame opens there, and then followed the frame's report: S1E1 chosen, S1E2 played. The page now moves the frame to S1E1 too (a frame already there is left alone), ignores the frame's own episode reports from the moment the source is chosen until it has been moved, and a frame that cannot be moved to the first episode keeps playing what it opened, as before.
- Player: a source whose site does not open in the browser is shown as unavailable, and the player moves on to the next source, instead of a blank frame called ready. VidSrc's `vidsrc-embed.ru` fails with a TLS error from the owner's network, but its frame still fired «load» with Chrome's error page inside; the page now makes one request to the frame's site and treats a network failure as an unavailable source.
- Player: on Rutube, which plays one video found by title, the series hint no longer asks to choose the episode «в плеере источника», where Rutube has no episode list; it says that the video was found by title and may not be the chosen episode.
- Player: in a narrow player the header buttons no longer cover the title. The player narrows with the window's height too, while the header turned its buttons into icons only for windows under 600px; it now follows the player's own width: «Предыдущая», «Серии» and «Следующая» become icons below 880px, every header button below 640px, and buttons that still do not fit move to their own row.
- The player fixes above were checked by `npm test`, with the new `tests/playerEpisodeArrows.test.cjs` and the host checks in `tests/playerEpisodeNavigationBridge.test.js` (both now part of `npm run test:pro-player`), and in the owner's Chrome: Seasonvar's bottom arrows move S1E1→S1E2→S1E1, «back» is disabled on S1E1 for KinoGo, Ex-FS and Seasonvar, both arrow pairs still change KinoGo and Ex-FS episodes, Rutube and films show no episode arrows, a picture click pauses and resumes on Rutube, HDRezka, Seasonvar, KinoGo and Ex-FS (once per click), Ex-FS stays on S1E1 when its frame reopens on S1E2, VidSrc is reported unavailable, and a 702px player shows its title with the episode buttons as icons in both themes. One KinoGo S1E2→S1E3 press loaded nothing within 25 s (the black next episode whose cause is fixed below), and the next press worked. AnimeGo, watch rooms and broadcasts were not played again after the change.
- Player: a series opens on the episode where you stopped. On KinoGo the saved progress lost its season and episode within 30 seconds of every start: KinoGo's player names the episode only in its own menus, its time reports came without it, and the page saved them as they were, so «Смотреть» went back to S1E1. A report without the episode now keeps the one the player shows, and KinoGo's reports name the episode their video was loaded with, so a report sent while the menu has already moved to the next episode is set aside instead of giving the old episode's time to the new one. Moving to another episode no longer saves the departing episode's position as the new one's either (S1E2 was saved at 2:13 of S1E1), and when the provider changes the episode itself the new one starts from its beginning. A progress record saved before this fix still has no episode, so such a series opens S1E1 once more and remembers from the next viewing.
- Player: when KinoGo plays the next episode by itself at the end of one, the header, both sets of arrows and the saved progress follow it. Before, the page kept the finished episode: the header said S1E6 while S1E7 played, S1E7's progress was not saved, and the next «Смотреть» reopened S1E6 from its start. The page also sends KinoGo's frame the mode in which the page owns the episode once the frame has built its player: it was sent only for 3 seconds after each navigation update, and a KinoGo source that took longer to mount never got it.
- Player: «Следующая», «Предыдущая» and the episode list on KinoGo no longer leave a black `0:00 / 0:01`. On another episode KinoGo's player pauses the video it leaves and builds a new one that starts only from its own play button; the extension's start request then played the old video again, took that for a start and never pressed it, so the new episode waited forever while the old one went on under the new header. The start request now leaves the old episode's video alone and starts the new one through KinoGo's button. This was the cause of the black «Следующая» on Breaking Bad S1E2 noted in `docs/TASKS.md`, whose entry is removed.
- Player: the play/pause button matches the video after an episode change. A new stream attached to the provider's element pauses it without a pause event, and a next episode that was already playing when swapped in sends no play event, so the button showed «pause» over a stopped video or «play» over a playing one.
- The fixes for the disabled arrow, the saved episode, KinoGo's own next episode, the black next episode and the play button were checked by the new `tests/playerAllplayEpisodeFollow.test.cjs` and `tests/playbackProgressEpisodeIdentity.test.cjs` (both in `npm run test:pro-player`; every case that describes a fix was also run against the previous code and failed there), the updated `tests/playerEpisodeNavigationBridge.test.js`, `npm test`, `npm run lint` and `npm run build`, and in the owner's Chrome through KinoGo: «back» disabled on S1E1; the saved record keeping its season and episode; «Смотреть» resuming S1E2, S1E6, S1E8 and S1E9 at their positions, with «Продолжить · S1E…» offered on the page (the «Продолжить» button itself was not pressed); the episode list; KinoGo's own moves S1E6→S1E7→S1E8 and S1E8→S1E9→S1E10 followed by the header and both sets of arrows; on Breaking Bad four header and three bar presses, S1E7↔S2E1 included; and `npm run test:live:player` on both series, where every source but VidSrc plays and Breaking Bad's «Следующая», black in the run before the fix, started in 1.6 s. Not played after these changes: AnimeGo's episode switching, watch rooms and broadcasts.

### Refactor

- The Rubik's Cube and chess load one vendored three.js subset, `libs/three.games.min.js`, which replaces `libs/three.rubiks.min.js`; `npm run vendor:three` now collects the names every game module imports, and chess added about 5 KB to it instead of a second copy of three.js. Battleship and chess share the player search and game-code helpers (`src/shared/services/OnlinePlayers.js`) and one configurable notifier that keeps the notices of both games in one stack; the Battleship tests and its two-browser game still pass.

</details>

<details>
<summary><strong>1.5.6</strong> — online Battleship, a quiz about your films, New Year music and one consistent look</summary>

### Features

- Networked Battleship («Морской бой») between extension users. An «Онлайн» card under the mini-games menu opens its own page: start an open game that everyone sees in the lobby, a private game a friend joins with a six-character code or link, or challenge a player found by name or @username (recent opponents can be challenged again from the results). The fleet follows the classic rules (10×10, one 4-deck, two 3-deck, three 2-deck and four 1-deck ships that may not touch, even at a corner) and is placed by click, drag, R or right click to turn, keyboard, or at random. The battle shows both boards with hits as red crosses, misses as dots and the cleared outline of sunk ships, the fleet still afloat, accuracy, a turn banner, short sound cues and a page title that marks your turn; at the end the opponent's fleet is revealed and either player can offer a rematch. The new `battleship` Cloud Function is the referee: fleets never reach the opponent before the end, every shot is resolved on the server, and a player who stays idle for 5 minutes can be claimed. With mini-games switched on, other extension pages show a notice for a challenge, an opponent who joined and your turn. Checked with two browsers against the Firebase emulators, the real handler and the real rules (`npm run test:e2e -- battleship`); not yet played between two real accounts. The Firestore rules and the `battleship` function were deployed to `movielistdb-13208` on 2026-11-16: the published rules were read back and match the project file, and the live function answers CORS, missing sign-in, foreign origins and wrong methods as tested.

- During the New Year season (15 December – 14 January, with seasonal decor switched on) the movie wheel plays its own music: a 58-second swung holiday tune written for the extension while it spins (celesta melody, strings, bass, brushes, triplet arpeggios, chimes and sleigh bells, looping without a seam) and a short bell cue when the film is picked, at the loudness of the regular tracks and under the same volume slider. Both are synthesized by `scripts/generate-newyear-wheel-audio.cjs`, so no third-party melody or recording is bundled; outside the season, or with the decor off, the regular music plays.

- Achievements: a seasonal «Кино под ёлкой» in «Особые», earned by rating 10 films between 15 December and 14 January, the dates of the New Year season. Any rated title counts, with or without cached metadata; ratings from holidays before the first season (2026/27) do not, so nobody receives it before 15 December 2026. Unlike the secret «Хэллоуин», it is shown in advance: until it is earned, its card and dialog say «С 15 декабря», and «До 14 января» while the season runs. The badge is a decorated fir under the northern lights, with a star, baubles, string lights, a film-reel ornament and gifts in the snow. A seasonal achievement now declares its window as `season` in `AchievementCatalog.js` (`npm run test:seasonal-theme` fails if it drifts from `SeasonalThemeService`), and its points are a bonus: they add to a profile's total but not to the maximum that ranks are shares of, since they can be earned only in season. «Хэллоуин» follows the same rule with its dates and condition unchanged, so the rank thresholds fell by about 1% (Легенда from 7569 to 7479 points) and no rank goes down. Checked in the e2e rig (built extension, Firebase emulators, real rules) in both themes: off season with 4 of 10, and earned with the tier saved to the user document; the «До 14 января» state is covered by `tests/achievementEngine.test.mjs` only. No rules or Cloud Functions change: `aggregateAchievementStats` counts the new id as it is.

- Mini-games quiz: before a round you choose «Мои фильмы» or «Популярные», and the choice is remembered. «Мои фильмы» takes the questions from your «Буду смотреть», favourites and rated titles, read from Firestore without Kinopoisk requests (it needs a signed-in account and at least five movies with a poster or a plot; otherwise it says so and offers popular movies). Two new kinds of question join the frame: a poster that starts zoomed in and blurred and clears up over 9 seconds, worth 100 points at once and down to 40 at the end, and a plot with the title (in any grammatical form) and every name hidden. The five questions mix the kinds; after an answer the full poster or the hidden words are shown, the feedback states the points, and the result counts correct answers separately from the score. Wrong answers now look like the right one instead of being picked almost at random: a bundled set of about 325 well-known films (`src/shared/data/games/movie-quiz/reference-pool.json`, with genres, years and setting tags such as antiquity, space, hitman or USSR) and the round's own movies are ranked by shared era and setting first, then shared theme (read from the plot and Kinopoisk countries for your own movies), shared genres and closeness in years; cartoons are kept apart from live-action films, series from films, science fiction from other films, and Soviet or Russian films from foreign ones; a movie without a plot takes its tags from the title. A plot about a Roman general now comes with «Троя», «Спартак» or «300 спартанцев», not with «Матрица» and «Интерстеллар»; a frame of the clown from «Оно» with other monster horror films such as «Ужасающий» or «Бабадук»; a period frame from «Холоп» with Russian period films such as «Тобол» or «Вий» rather than modern comedies; the machine war of «Матрица: Перезагрузка» with «Терминатор 2» or «Я, робот», not «Последний самурай»; dinosaurs with «Годзилла» or «Конг: Остров черепа», not «Хатико». A plot that quotes its own title («К событиям «Ледникового периода 3»…») hides the whole quotation, part number included. Checked offline in Chromium with a stand-in library and local posters in both themes; not yet played with a real account or the live Kinopoisk API.

### Fixes

- Random: a film whose Kinopoisk poster comes in a Yandex size (an address ending in `/orig` or `/600x900` on `image.openmoviedb.com` or `avatars.mds.yandex.net`) can be added to the marathon again. The `randomMarathon` function took only posters ending in .jpg, .png or .webp on three hosts, while the page sends any poster `PosterUrl` allows, so such films failed with «Не удалось проверить данные фильма». The function now accepts the same posters as the page and drops one it cannot use instead of refusing the film; the page then shows the Kinopoisk poster by ID. `tests/randomMarathonFunction.test.cjs` checks that the two lists agree. Deployed to `movielistdb-13208` on 2026-11-16.
- One-button notices (`ConfirmDialog.alert`, used for errors across the extension, the marathon included) showed a needless «Отмена» next to «Понятно»: the shared `.btn` display overrode the `hidden` attribute. The dialog footer now hides it, and `tests/confirmDialog.test.cjs` checks the rule; a Chromium check showed one button for a notice and two for a confirmation.
- Rating sync checks the personal score on each connected site before sending an update. Kinopoisk and IMDb each skip the write when the score already matches, including on retries.
- The last movie of a marathon is picked by the «Выбрать последний фильм» button itself. The button used to open the wheel with a single film, which then never spun.
- New Year season: cards, the results bar on Ratings, Search and Collection, and the «Пул» / «Киномарафон» buttons on the random page are solid again. Their faint tints were drawn for a flat page and turned into coloured glass over the aurora.
- Player: dragging or clicking the volume slider now shows the volume percentage at the top of the video, like the arrow keys do. The badge stays lit while the slider moves instead of blinking on each step, and hides 1.5 s after the last change.
- Rated: the edit-rating dialog is a native `<dialog>` opened with `showModal()`. The browser now makes the page behind it inert, keeps Tab inside it, closes it on Escape and returns focus to the button that opened it, replacing the hand-written focus trap and Escape handler; the slider still takes focus on open, and a press on the dimmed background or Cancel still closes it. It looks the same in both themes. `tests/ratingsDialogBrowser.cjs` (part of `npm run test:ratings-page`) checks this in Chromium.
- Ratings: «Показано: N из M» and «Все оценки» no longer run together, and the results bar has the corner radius of a bar under the filter panel instead of the search page's fully round pill.
- Corners follow one rule across the extension. Every CSS corner radius now uses the 4 / 8 / 12 / 16px scale by role: labels 4px, anything clickable 8px, cards and panels 12px, page surfaces and modals 16px. About 20 stray values (6, 10, 14, 20px and others) are gone. Tabs on Movie Details and Profile, the navigation links, filter choices and tags, the Random page buttons, comment reactions and the player's restore button are no longer pill-shaped; status and profile badges are small rectangular labels. Only counters and progress or slider tracks stay round, under the new `--radius-pill` token, and square icons use `--radius-circle`. `--radius-full` was `50%`, which drew the admin user and rating counters and progress bars as ellipses; it is now an alias of the pill. The rule is written down in `docs/design-system.md`. In the e2e rig only the film-page screenshots changed (the tabs), in both themes, and their baselines were updated; Profile, the navigation and the admin pages were not looked at in a browser.
- Search, Bookmarks, Collection and the navigation bar escaped text with the `textContent`/`innerHTML` trick, which leaves quotes as they are. On Search the result went into `alt="…"` of other users' avatars, and on Bookmarks into icon `title`/`aria-label`, so a display name containing `"` could break out of the attribute. All four now use the quote-safe `Utils.escapeHtml`, and `tests/securityHardening.test.js` checks it.
- Page stylesheets no longer redefine global design tokens for every component on the page. Profile replaced `--ease-spring` with a curve that has no spring and changed `--ease-out`, and Random set `--transition` to `all 180ms`, so the navigation, cards and dialogs moved differently on those pages. Their own rules keep the same curves under the shared `--ease-out-soft` / `--motion-ease-out` tokens and a page-local `--random-transition`. Movie Details repeated the global values word for word, and `common.css` held a second `--z-modal` (1040) that `theme.css` always overrode with 10000; those duplicates are gone.
- Empty and error states look the same on every page. Ratings, Collection, Search, Profile, Random, Movie Details and Person Details each restyled them, up to five competing definitions on one page (Ratings drew `.empty-state` from `common.css`, `components.css`, two blocks of `search.css` and `ratings.css`), so icons, sizes, colours and buttons differed from page to page and the whole error block of some pages was red. Now one definition in `components.css` draws a bordered card with a round icon, title, text and a standard primary button; only the error icon is red, and a page-level error is a centred card. Loading spinners on Search use the shared `.app-loader` like the other pages, and the page stylesheets lost their leftover spinner and `.loading-section` rules. Checked in Chromium on the static pages of all seven in both themes.
- Type, shadows, layering, motion and breakpoints each follow one scale, like the corner radius. Font sizes went from 117 values (13px, 13.5px, 0.8rem, 0.82rem, 0.85rem…) to an 11-step scale of tokens (10–48px; `--font-size-sm` is now 13px and 14px is `md`), and weights to 400–800; `var(--font-size-md)`, used but never defined, now exists. 201 drop shadows from 134 hand-written variants use the theme-aware `--elevation-1/2/3`, which also softens them in the light theme. z-index has six named layers in `theme.css`; the Movie Details modal and the Random pool and roll dialogs sat at 500–600, under the navigation bar, and now cover it like other modals. Transitions use the motion tokens for duration and easing (hover fades are 180ms instead of 300ms), and the old `--transition-*` / `--shadow-*` tokens are aliases. Media queries use seven widths instead of 31. Visible effect: navigation links and some card and stat text are up to 1px smaller, the navigation bar is 1px lower, and the Home skeleton cards follow the new card height. The YouTube player page and the update instructions page, which load without `common.css`, keep literal motion values; this also makes `tests/motionP0BrowserSmoke.cjs` pass again. Checked by the unit suite, the motion and filter browser checks and the e2e rig (Home, film page, rating dialog and guest navigation baselines updated after review).
- KinoGo plays in the extension's own player again where the site still prints an old balancer address. For «Джуманджи» it printed `api.embf.net`, which the balancer has retired; the extension did not know that domain, so KinoGo showed the balancer's own player instead of ours (Ex-FS, already on `femd.ws`, was not affected). The balancer's `actualize.js` now writes retired zones as groups (`(?:embedstorage|embf|multikland)\.net`), and the extension read only 3 of its 35 domains; it now reads both group forms, and `embf.net` is in the built-in list as published on 2026-11-17. `tests/balancerDomains.test.cjs` covers the current format. Checked in the owner's Chrome: KinoGo for «Джуманджи» now opens `api.femd.ws/embed/movie/937` with the extension's control dock and plays at 1920px.
- Vote counts read the same on every page: «1,2 тыс.», «582 тыс.», «1,1 млн» (or «1.2K» in English). Movie Details already wrote them this way, while Search showed «1.2k», compact cards «1k» and the Random vote slider «2.0M». Home and the calendar kept a stored `0`, empty string or `false` as "nothing stored" (`|| null`); they read it as stored now.
- Mini-games: Tetris and Snake start from a zero score. They never sent their opening numbers to the shared sidebar, so a new round or another game kept showing the last one's score (Snake opened after a Tetris game read «Счёт 176»).
- Mini-games: Snake waits for the first arrow key, WASD or swipe, with a hint on the board, instead of setting off the moment it is opened and hitting the wall about 1.6 s later. Setting off backwards turns the snake round, and leaving the window before the first move no longer pauses it.
- Mini-games: the games window keeps one width (up to 940 px) and one top edge for the menu and every game, so the tabs, sound and close buttons stay in place when another game is opened. It used to change from 620 to 1060 px and re-centre on each switch; the menu now lays its cards out in three columns.

### Refactor

- `movie-details.js` is 1,600 lines shorter (14,168 → about 12,540). User ratings and reviews (the live list and its Firestore listener, review cards and reader, comment reactions, the rating dialog and the spoiler selection popup, 45 methods) moved verbatim into `UserRatingsPanel.js`, installed onto the page the same way as `MetaRenderer.js` and `TorrentSourcePanel.js`; The Numbers chart tooltip joined the rest of the chart in `MetaRenderer.js`; seven unused `legacy*` render methods (old trailer, videos, studios, critic ratings and franchise markup) were deleted. Each moved method was compared with the committed version: only whitespace-only lines changed.
- Copied helpers now call one shared version in `Utils`: the Russian plural rule (Admin, Downloads, Movie Details facts, torrent tracks and Search dates had six hand-written copies; the Search one would have said «21 дня»), the compact number format (`Utils.formatCompactNumber`), and the 24-hour `localStorage` cache of the seasons, sequels and trailer parsers (`Utils.readTtlCache` / `writeTtlCache`, same stored format, 65 lines fewer). Test harnesses for pages that load `Utils.js` now evaluate the real file instead of stubs without these helpers.
- Removed dead code, about 1,600 lines. `src/shared/utils/helpers.js` was loaded by six pages, but `Utils.js` replaced its `window.Utils` right after; `SimilarMoviesParsingService.js` was loaded nowhere; 18 `Utils` methods (`debounce`, `throttle`, `formatNumber`, `shuffleArray`, `copyToClipboard`, the URL-parameter helpers and others) and `firestore.formatTimestamp` had no callers. 219 CSS rules for classes that no page, component or script uses are gone, among them an unused utility set in `common.css` (`d-none`, `m-0`, `p-md`, `rounded-*`, `shadow-*`…), old movie-card buttons, a custom video control bar and an old next-episode banner; 20 selector lists lost only their dead entries. Before removal every class name was searched in all extension JS, HTML and content scripts, including class names built at runtime; the e2e rig shows no screenshot change.

### Docs

- `AGENTS.md` states the browser-support policy (current stable Chrome only, no cross-browser fallbacks, no origin-trial or flag-gated features) and points agents to Google's Modern Web Guidance skills (`modern-web-guidance`, `chrome-extensions`) for web UI, CSS, client-side JS and Manifest V3 work.

</details>

<details>
<summary><strong>1.5.5</strong> — franchise icons for collections, instant Bookmarks, lighter animated avatars and updates</summary>

### Features

- The collection icon picker has a **Франшизы** section with 51 colour tiles in six groups: **Marvel** (Мстители, Железный человек, Капитан Америка, Тор, Халк, Человек-паук, Доктор Стрэндж, Чёрная пантера, Стражи Галактики, Человек-муравей, Люди Икс, Дэдпул), **DC** (Бэтмен, Джокер, Чудо-женщина, Аквамен), **Кино** (Звёздные войны, Дюна, Джеймс Бонд, Гарри Поттер, Властелин колец, Матрица, Парк и Мир Юрского периода, Пираты Карибского моря, Форсаж, Миссия невыполнима, Джон Уик, Индиана Джонс, Терминатор, Охотники за привидениями, Назад в будущее, Крёстный отец, Рокки, Люди в чёрном, Голодные игры, Годзилла), **Ужасы** (Пятница 13-е, Чужой, Хищник, Оно, Хэллоуин, Кошмар на улице Вязов), **Сериалы** (Игра престолов, Очень странные дела, Во все тяжкие, Шерлок, Игра в кальмара, Ходячие мертвецы) and **Мультфильмы и аниме** (Ледниковый период, Ван-Пис). Each tile uses the series' colours and an object it is known for (the gauntlet with six stones, a sling-ring portal, crossed light swords, a sandworm's mouth, a red balloon by a storm drain) and does not copy a logo: Batman is a bat signal over a night city. The tiles stay recognisable at the 16px size of the «⋮» menu, show larger in the picker under a heading per group, and name the franchise on hover. `docs/design-system.md` lists collection icons among the places where colour is allowed.

- Collections no longer take uploaded pictures as icons; their icons are the drawn ones and the franchise tiles. The «Upload Custom Icon» button, the row of earlier uploads in the picker and the code that wrote to and deleted from Storage are gone. A collection that still has an old picture shows the folder icon, and opening it for editing preselects the first icon. The extension also deletes the local history of uploaded pictures (up to 50 of them), which since 1.2.8 had been written under the key `undefined` because its key name was lost. The Storage rules no longer allow anything under `collection_icons/`; they were deployed to `movielistdb-13208` on 2026-11-09, and no collection in Firestore points to an uploaded picture any more (three were cleared on two accounts). The files under `collection_icons/` are deleted from the Firebase console, because the service account has no Storage access.

- An animated avatar or banner is uploaded several times lighter. A GIF chosen in the profile editor keeps its animation but is re-encoded in the browser as an animated WebP at the size the profile shows it (an avatar is scaled until its shorter side is 256px), and that copy is uploaded when it is smaller; otherwise, and in a browser that cannot make it, the GIF is uploaded as before. The preview in the editor shows the copy, and saving waits for it. Run through the same code in Chromium, the eleven GIFs now in Storage went from 18.1 MB to 4.6 MB, in 0.1–0.9 s each; a 191-frame banner came out larger and stays a GIF. A cropped still image is stored as WebP too, whatever it was. Images already uploaded are not converted: they change when their owner uploads again. Checked in the built extension up to the file queued for upload (`tests/e2e/specs/profile-image-upload.spec.cjs`); the upload to Storage itself was not run.

### Fixes

- A collection icon no longer pushes the collection's name aside. Choosing one of the standard icons when creating or editing a collection saved only `<svg viewBox=`, because the picker kept the icon's markup in an attribute that ended at its first quote. The browser turned that fragment into a 300×150 picture that took the name with it: in a film's «⋮» menu the name and its check mark landed in the far corner of a large empty block, and the Bookmarks sidebar showed «Дюна⁰». The picker now saves the whole icon, and every place that draws a collection icon (the film's and cards' «⋮» menus, the Bookmarks sidebar, Search, «Add to Collections», the collection page) draws it at a fixed size. A collection already saved with the broken value shows the folder icon until you pick its icon again; opening it for editing preselects the first icon, so saving repairs it.
- In the light theme, the name of a collection that already holds the film no longer disappears from the «⋮» menu: it was painted white on the white menu, both when the menu opened and right after adding the film on Bookmarks.
- Bookmarks switches between «Все», «Смотрю», «Просмотрено», «Буду смотреть», «Избранное» and collections at once: measured in the owner's profile (72 bookmarks), a switch went from about 1–1.2 s to 2–15 ms. Each switch used to query Firestore again for every shown film and read all of local storage (38.6 MB) for watching progress. The page now loads card data and progress once per visit, fetches the remaining bookmarks in the background after the first list, rereads progress only when it changes, and takes a collection's films from the list it already loaded. Watching progress everywhere is read through the progress keys alone (about 720 ms down to 26 ms). A late answer from an earlier click can no longer replace the list chosen last.
- The «⋮» menu next to a collection's name on Bookmarks opens. It was added inside its own button with a class the styles never open, and a press on an item reached the button first and removed the menu. It now opens below the button on a click or Enter, closes on a click elsewhere, on Escape or when another list is chosen, and marks «Delete Collection» as destructive.
- Bookmarks refreshes its collection list from the server even when it has a cached copy, so films added to a collection on a film's page show up, and the sidebar counts change as soon as a film is added to or removed from a collection on Bookmarks. The «Дюна» collection showed 0 while holding three films.
- A film opened from **Downloads** no longer ends on «Этого фильма нет в Kinopoisk» when TMDB does not answer. The page sent the film page only a TMDB ID and a title, without a year, and the film page then searched Kinopoisk by title and year, which cannot confirm a match without the year. Downloads now finds the film's Kinopoisk ID among the TMDB–Kinopoisk mappings this browser has already verified (an exact external ID, an admin mapping or a single exact title, year and type match, never a title alone), and «Смотреть» and the title open the film by that ID, like any other card. The film page's TMDB-ID route checks the same mappings before any search, so links opened from elsewhere without a year also open. When TMDB does not answer, a downloaded film this browser has opened before takes its title, year and poster from its saved card instead of the empty placeholder; that card is used for the visit only, so TMDB is asked again next time. Checked in Chromium with a TMDB proxy answering 503 (`tests/downloadsPageBrowser.test.cjs`) and in the owner's Chrome: «Супер 8» showed its year and poster and linked to `movieId=517433`, and the old link without a year opened the film. A film this browser has never opened still depends on TMDB for its poster and on the title-and-year search.

### Refactor

- Extension updates download the release archive from GitHub first and use the Firebase Hosting mirror only when GitHub cannot deliver it. The mirror used to come first, so every installation drew every release from the Hosting transfer quota: about 1.1 GB in the 30 days to 2026-11-09, all of it this one archive. The order is the `assetUrls` list of the signed `update.json`, and installed updaters follow it, so it applies from the next release without an updater update. Where GitHub is unreachable, an update now waits out its GitHub attempts (up to three, 15 seconds each) before it uses the mirror. The release job still downloads the mirror copy once per release to verify it.
- The release archive is about a quarter smaller: 11.15 MB against 14.58 MB for 1.5.4, measured on a local build packed with the release steps. It no longer carries source maps (247 files; `npm run build` still writes them for local debugging, and an error in an installed release now points at minified code), and the Live standby background is a 107 KB WebP instead of a 2 MB PNG. The WebP was compared with the original side by side and checked on the Live page served as static files, not in a loaded extension.

</details>

<details>
<summary><strong>1.5.4</strong> — MediaPlayer Suite 0.1.8: a film's converted copy stays on the film's disk</summary>

### Fixes

- MediaPlayer Suite 0.1.8 ships with this release. A film that needed conversion for the browser left its converted copy (13–18 GB per film) in the Suite's own folder on drive C:, even with the film folder on another disk, and the copy was never deleted: a deleted or expired film took it along only while the conversion was still in memory, at most 15 minutes after the player closed. On the owner's machine that folder held 49.6 GB for three films. The copy now lives in the film's own folder, on the disk chosen for films, and is deleted together with the film by hand or by the retention period. Copies made by earlier versions are removed after 7 days without use. Checked by MediaPlayer's tests and its staged-bundle checks; the update itself on an installed Suite was not checked before release.

</details>

<details>
<summary><strong>1.5.3</strong> — A Downloads page for every torrent, the whole film on a downloading torrent's track, with MediaPlayer Suite 0.1.7</summary>

### Features

- A torrent that is still downloading shows the whole film on the player from the start. The time reads, for example, «4:20 / 2:04:00» instead of growing with each converted piece, and the track spans the full length in three parts: solid where the film can be watched now, bright dashes where the file is on disk and MediaPlayer is still preparing it, and dim dashes where it is not downloaded yet. Dashes rather than colour keep it apart from the solid buffer of streaming sources. Over a part that cannot play yet the cursor becomes a crossed circle, the hint shows the time with «Ещё не скачано» or «Скачано, готовим к просмотру» and no frame, and a click there does nothing; the arrow keys and End stop where the film can play. The length comes from MediaPlayer's `totalDurationSeconds` and the dashes from the file's download progress, which only approximates time; a file whose length MediaPlayer cannot read keeps the old growing timeline, and a fully converted film looks as before.
- A **Downloads** page lists every torrent the local MediaPlayer keeps, not only the current film's. A film is one card, a series is one card with its episodes, and a copy MediaPlayer could not tie to a film says so instead of offering «Смотреть». Filters (all, downloading, ready, paused, errors) with counts, search by the Russian or original title, sorting, the size on disk and total speed, and the download folder and retention period from MediaPlayer. Each copy can be paused, resumed or retried and deleted after a confirmation; checkboxes select several copies or every shown one, and a bar at the bottom pauses, resumes or deletes them together (Escape clears the selection). «Смотреть» opens the film's page, whose player starts that exact copy at once — a series first selects its episode — without searching for releases; the panel says other releases were not looked for. The list refreshes every 2.5 seconds while the tab is visible without losing focus or selection; when MediaPlayer stops answering it keeps the last list marked as outdated, disables the actions and retries less often. The header shows the Downloads icon only when MediaPlayer is enabled and connected in Settings, so without MediaPlayer there is no such entry at all; a connected MediaPlayer whose service is down keeps it. `settings.html?pane=mediaplayer` now opens the MediaPlayer section directly. Checked in Chromium with a fake MediaPlayer (`tests/downloadsPageBrowser.test.cjs`, screenshots in `artifacts/downloads-page/`, dark and light, 1280 and 390 px) and in the owner's Chrome against the real MediaPlayer: the list, poster, folder, retention and header icon, and «Смотреть» opening the film's player on that copy with its torrent session started. Decoded frames were not observed there: MediaPlayer was still converting that 19%-downloaded 2160p file after 2.5 minutes, as it does when the copy is started from the film's own panel. `npm run test:live:player -- 301` ran, but its windows were hidden, so it says nothing about playback.

### Fixes

- The torrent panel no longer stays on «Проверяем локальный MediaPlayer…» when opened in the first seconds after a film page loads. It treated its request as outdated whenever the film object changed, and the page replaces that object with an updated copy of the same film (ratings, box office, background refresh) right after loading; now only another film or a newer request makes it outdated.
- A torrent that is still downloading starts from the beginning again instead of where MediaPlayer has prepared it up to. While a file downloads, MediaPlayer's stream is a growing playlist, and hls.js took it for a live broadcast and started at its end, so a film downloaded past the middle began playing from the middle. The player now asks for the start explicitly (a saved position still applies), and a retry while MediaPlayer answers "not ready yet" before the first frame keeps that start instead of jumping to the end. Checked with real hls.js in Chromium (`tests/torrentHlsStartBrowser.test.cjs`: 24 s live edge before, 0 s after, also after a retry) and in the owner's Chrome on a film downloaded to 55%: playback began at 1.3 s with frames advancing.
- The frame preview over the player's track shows the right frame at once. While the film plays, the player prepares in the background one frame for each point the pointer can reach on the track in fullscreen (1866 points for a two-hour film on a 1920-pixel screen), working forward from the current position. Preparation waits while the film is starting, seeking or short of buffered video, while the pointer is on the track and while the tab is hidden. A point not prepared yet shows only its time until its own frame is decoded; a frame of another moment is never shown in its place. Each frame downloads only the piece of video that holds it, in the source's lightest quality: on HDRezka the lightest quality the film offers, resolved after the film shows its first frame and replaced by the playing stream if it fails. Torrent and HDRezka frames are kept on the computer for the film's length plus an hour (at least two hours) and deleted after that, so reopening the film within that time shows them at once; frames of sources inside a provider's frame live only while the player is open. Checked in the owner's Chrome: on a 1080p remux torrent about 1.8 frames a second were prepared, a prepared point appeared on hover with no wait, and 385 frames took 2.2 MB; Rutube previews used its 144p stream. Sources inside a provider's frame (KinoGo, Ex-FS, VidSrc) pick this up after the extension is reloaded and were not checked live.
- MediaPlayer Suite 0.1.7 ships with this release. A paused download now really stops: with the player open, MediaPlayer kept downloading a paused film while its card showed 0 B/s, because the reader feeding the conversion asked for the next missing piece by itself. A pause now closes that reader; the conversion reads what is on disk, waits at the first missing piece and continues from the same byte on resume. A large partly downloaded film also resumes after the service restarts instead of turning to an error: checking the stored pieces no longer counts against the 45-second metadata deadline, and the verified pieces are saved, so later starts do not hash the whole file again. The first start after the update still checks everything once (34 GB took about four minutes on a hard disk in the owner's check).

### Docs

- Checks in the owner's Chrome no longer stop on Chrome's "Allow remote debugging?" question in the middle of a long task. `npm run live:bridge` connects once at the start of the task, while the owner is at the screen, and keeps that one allowed connection: `npm run test:live:player` and other checks (`node tests/live/chrome-bridge.cjs send|eval`) go through it without a new question. It accepts commands only on 127.0.0.1 under a random address, stops after two idle hours, when Chrome closes it or on `stop`, and gives up after 30 minutes without an answer, in which case the live check is reported as pending instead of waited for. The question itself is never answered by a script: it is Chrome's protection against any program on the computer taking over the profile. `AGENTS.md` and `tests/e2e/README.md` describe the order. Checked against a stand-in debugging server, not yet in the owner's Chrome.

</details>

<details>
<summary><strong>1.5.2</strong> — MediaPlayer Suite 0.1.6: a new download of a big film no longer freezes the media player</summary>

### Fixes

- MediaPlayer Suite 0.1.6 ships with this release; the extension code is the same as in 1.5.1. Starting a new download of a big film could freeze MediaPlayer for several minutes: torrent pieces arrive out of order, a peer can hand over a piece near the end of the film first, and Windows then filled the whole file with zeros up to it (about 40 GB, roughly six minutes on a hard disk). Until it finished, the film page showed «MediaPlayer недоступен» and the film did not start. Suite 0.1.6 makes torrent files sparse, so such a piece is written at once. The release is announced only in the history of «Что нового», with no window.

</details>

<details>
<summary><strong>1.5.1</strong> — Steady KP and IMDb ratings, a readable light theme and clear torrent files, with MediaPlayer Suite 0.1.5</summary>

### Fixes

- KP and IMDb ratings arrive steadily on Home, the film page and Rated. On all three, measured in the owner's Chrome, the slow parts turned out to be separate faults:
  - Every hidden Kinopoisk page answered and was then ignored. For a signed-in user the site adds `?socialAlias=...` to the address's hash, which became part of the request ID, so the worker waited out its 8-second timeout (0 answers of 22 film pages and 10 searches measured). The ratings were there after 1.5 to 4.5 seconds and now arrive. The scraper also no longer acts in Kinopoisk tabs the owner opens.
  - The `imdbRatings` function was never deployed and answered 404. It is live now, so titles Kinopoisk has no IMDb rating for get one (Мангуст 5.0, Квест Вижна 7.8).
  - A title with no IMDb block on Kinopoisk lost its Kinopoisk rating too when the hidden page failed. The rating and vote count from Kinopoisk's API now stay.
  - A search for a title Kinopoisk does not have held its hidden page for the whole 8-second timeout. The «ничего не найдено» page now answers as soon as it loads (about 4 seconds in the owner's Chrome) and frees the page for the next card.
- Home cards no longer wait for each other or for scrolling. Cached ratings are on a card when it appears instead of after a skeleton, a slow title no longer holds back the other cards in its group, and an answer that arrives after a card left the screen is kept instead of being fetched again on the next visit. Cards that stayed on a skeleton for the whole visit because their saved record lost its verified identity now take it. The next row is read before it scrolls into view.
- Two titles that share a Russian name no longer both stay without ratings. The one whose Russian and original names both match is taken (Укрытие, Silo: КП 7.8, IMDb 8.1, where Haideu is also «Укрытие»); a shared name or a nearer year alone still decides nothing, and two cards with the same name and year no longer share one answer. A title Kinopoisk cannot identify at all now shows its IMDb rating, read through TMDB's exact IMDb ID (Отель Хазбин 7.6, Надежда 6.6), and Kinopoisk is still asked again later.
- Home's background refresh, about once in four hours, no longer rebuilds every card. Cards that did not change keep their poster and ratings, and an unchanged hero stays on its page.
- The same title shows the same rating across sections. An older copy kept for one section no longer overwrites the newer rating (Квест Вижна showed 7.2, then 7.9, while Kinopoisk had 7.1).
- The film page shows ratings as soon as they are known. Both tiles hold their place from the first paint, so the buttons below no longer jump. A rating already found on another page is there at once, and Kinopoisk's no longer waits behind a skeleton while IMDb is looked for (Мангуст showed two skeletons for over 26 seconds). The number no longer rolls up twice or starts below zero (after a busy moment its first frame showed −4.3), and an older cache no longer lowers the vote count.
- Rated no longer shows a person's score as the Kinopoisk rating. A film with no saved rating showed the rater's score under «Кинопоиск» until the real rating came (Ведьма из Блэр: 2, then 6.5). A rating that arrived before its card was in the list is no longer lost (Пробуждение stayed at 8 and «—» for the whole visit), an IMDb value no longer stays grey like a missing one, and parallel saves no longer lose each other's titles, which made a film load again on every visit.
- Leaving Home or the catalogue frees the hidden Kinopoisk pages queued for its cards, so the film page opened next is not behind them.
- KP and IMDb badges keep their order whatever their state, and provider ratings always print one decimal: 7.0, not 7.
- A title Kinopoisk does not have no longer opens a dead end. Cards from Home, the catalogue, a person's filmography and the New Year gifts find their film on Kinopoisk first; when that search finished without a card (Образцовый гражданин, TMDB 1792170), the page showed «Что-то пошло не так» with a «Повторить» that only ran the same search again. It now says «Этого фильма нет в Kinopoisk» and offers «Вернуться назад». A search that did not finish (a timeout or a blocked page) still offers «Повторить», now under «Kinopoisk временно недоступен», and the retry replaces the failed attempt in the tab's history, so Back leads to the page the card was on.
- The Kinopoisk and IMDb tiles on the film page can be read in the light theme. Against the light tile, Kinopoisk's pale orange label and number stood at 1.7:1 and 2.7:1, IMDb's pale yellow at 1.2:1 and 1.6:1. Each is now a deep shade of its own colour, burnt orange for Kinopoisk and gold for IMDb, at no less than 6.3:1 on a plain tile, 5.8:1 on hover and 4.7:1 under the poster's glow in the browser rig. The placeholder shown while a rating loads can be seen there too; its shimmer was white on white. The dark theme's colours are unchanged.
- While a rating loads on the film page, only its placeholder is dimmed. The whole tile used to fade to 72%, which took the provider's name down to 2.9–3.6:1 in the light theme; the name now keeps its full colour in both themes.
- IMDb and Kinopoisk ratings can be read in the light theme outside the film page too: on the cards of Rated, Collection and Bookmarks, in Rated's rating dialog and on the Random result. IMDb's yellow stood at 1.5–1.6:1 there, Kinopoisk's orange at 2.3–3.0:1 and the dialog's amber Kinopoisk badge at 1.6:1. They now take the film page's deep shades, gold for IMDb and burnt orange for Kinopoisk, at 6.0:1 or more in the browser rig; the dark theme keeps the brand colours. The orange Kinopoisk badges on posters keep their fill and now carry near-black text in both themes, as IMDb's yellow ones do: white stood at 3.4–3.7:1, near-black reads at 5.2–5.6:1.
- Bookmarks cards are light in the light theme. They kept the dark theme's glass, which turned mid-grey on the light page and hid the year and the «Кинопоиск» and «IMDb» labels (1.0:1). They now take the standard card surface, shadow and line above the ratings, as on Collection; the year and labels read at 7.0:1 and 5.2:1.
- The torrent file list shows what is happening. Pressing a file gave no sign in the list: it still read «Выберите файл» while the release connected. The pressed file is now marked «Запускаем…», the line above names it with its size, and the file on screen reads «Сейчас играет»; choosing that file again goes back to it instead of starting it from zero. In a film release the file MediaPlayer suggests comes first with «Рекомендуем» and «самый большой файл — обычно это сам фильм», and the rest follow by size. A Blu-ray copy, a list of numbered `.m2ts` parts such as two `00005.m2ts`, says that the film is the largest file and the others are usually menus, trailers and extras.
- Numbered Blu-ray files can be told apart without starting each one: MediaPlayer Suite 0.1.5 reports what the disc says about them (optional `path`, `durationSeconds`, `audioTracks` and `subtitleLanguages` per file in the prepare answer). Each file then reads, for example, «Фильм целиком · 2 ч 4 мин · 39 ГБ», «Озвучка: японский, русский ×3, английский · Субтитры: русский ×2, английский», with «Доп. материал» for parts from 3 to 60 minutes and «Короткий ролик» for menus and logos; the film list follows length, and same-named files of several discs show their folder. With an older MediaPlayer the list stays as described above.
- Torrent audio tracks name their language: «Русский · Дубляж · 5.1 · AC3» instead of `rus`, «Японский» instead of `jpn`, with `pcm_bluray` shown as PCM and 7 channels as 6.1. A Blu-ray `.m2ts` file keeps its track languages outside the video file, in the disc's clip information; MediaPlayer Suite 0.1.5 reads them there, names the tracks and plays a Russian track by default when the disc declares one. When the languages cannot be read, the tracks are numbered and the panel says the languages are not marked and where to switch the dub.
- MediaPlayer Suite 0.1.5 ships with this release. Besides the Blu-ray changes above, a download can be deleted while a conversion still reads it, release quality follows what the title states (`UHD BDRip 1080p` is 1080p, not 4K), and 4K films that trackers file under the TV section are found.

### Docs

- [`tests/e2e/README.md`](tests/e2e/README.md) now gives the quickest order for checking the player in the owner's Chrome, a way to tell a closed debugging port from an unanswered question, and how to read `nothing`, `window hidden` and black screenshots.
- [`docs/design-system.md`](docs/design-system.md) names the light-theme shades for provider text on a light surface: `#7e5400` for IMDb and `#a03b02` for Kinopoisk. `npm run test:visual-design` accepts both in shared stylesheets.

</details>

<details>
<summary><strong>1.5.0</strong> — The player's sources are back, torrents move beside the player, the New Year season arrives on 15 December</summary>

### Features

- New Year season, 15 December – 14 January, with its peak on 1 January. Home gets «Новогодний сеанс», an Art Deco cinema sign with a neon title, running lamps and a flip-board countdown to midnight, a decorated tree breaking through its top edge and a pile of gifts. Among the ornaments are angels, a snowman, bells, a candy cane and, for a cinema, a popcorn tub and a clapperboard, and none of them is yellow, so they stand out against the tree's warm light. Any gift opens onto a New Year film, and the card says so while the film is on its way. Santa's sleigh and reindeer cross the sky behind the content, and on 1 January the sign says «С Новым годом!» over fireworks. «Свернуть» folds the sign into a one-line strip that stays on Home with the time left and brings it back with one click; the choice is remembered until the season ends. To look at a season out of its dates, set `movieExtensionSeasonPreviewDate` in the page's `localStorage` to a `YYYY-MM-DD` date and reload.
- Every page gets the winter around it: northern lights and stars behind the content, falling snow that the cursor pushes aside and that settles on posters, a snowy forest in the margins on wide screens, and a snowed-in clapperboard logo, which also replaces the big icon on Random. The broadcast page keeps a still sky and the forest, with no snow across the video. The Settings switch for seasonal decor turns all of it off, the player and hidden tabs pause it, and reduced motion leaves one still picture.
- The catalogue accepts a `keyword` in its link, so the sign's «Новогодняя подборка» opens New Year films.
- The torrent picker is now a side panel. «Торрент» opens it next to the player and moves the player aside, so the video stays fully visible; pressing it again closes the panel and restores the width. Below 900px wide the panel sits under the player.
- Release rows lead with what differs between releases: quality, voice-over, size, tracker and seeders, with the full release name on a muted line. All releases are in one scrolling list, the filters offer only the qualities that were found, and «Рекомендуем» marks a top release only when it has enough seeders.
- Releases and saved downloads are two tabs of the panel, and the current download stays pinned above them. A paused or finished download is managed with compact icon actions.
- `npm run test:live:player` plays real films in the owner's running Chrome, with their extension, profile, sign-in, blocker and network, which is where the source failures below showed up and the rig's Chromium could not explain them. It opens its own windows, presses «Смотреть» with a real click, then tries «Следующая» and every offered source, and counts a source as playing only when frames are decoded and time moves. It puts back the title's last source, preference and positions and the local source-health counters when it finishes, except the position a provider frame keeps in that site's own storage, reports a failure in a hidden window as `window hidden`, because Chrome loads no media there, and leaves screenshots in `.e2e-output/live/`. It needs Chrome's own switch at `chrome://inspect/#remote-debugging`: see [`tests/e2e/README.md`](tests/e2e/README.md).
- `npm run test:e2e:player` checks the player on real sources: the built extension finds and plays real films in Chromium with real clicks, with uBlock Origin Lite as a viewer has it, while Firebase stays on local emulators and production hosts cannot be reached. A source passes only if frames are decoded, time moves, the length matches the film and the picture is neither black nor frozen. It covers every offered source on a film, a series and an anime, the controls, the layout in both themes at three window sizes, and episode changes, and writes one row per source to `.e2e-output/player-summary.md`. What it found about individual sources is in [`docs/TASKS.md`](docs/TASKS.md).
- `npm run test:e2e` adds a browser test rig: the built extension runs in real Chromium on Firebase emulators with the real security rules, and its tests click through Home, the film page, the rating dialogs, Settings and the old list-page links. It records per-frame motion, layout jumps and wrong-theme flashes, renders filmstrips, and compares screenshots in both themes. It has not been added to `npm test` or CI.
- With `movie_details_perf_debug` on, the film page prints a timing report to the console: every stage from the navigation to the poster, and the data requests made before the first content. Reports from several openings are kept and copied together with `copy(MovieDetailsPerf.exportReports())`, so a real browser's network can be measured. See [`docs/movie-details-performance-tracing.md`](docs/movie-details-performance-tracing.md).

### Fixes

- A guest's sign-in invitation on Home fits narrow windows. The «Войти / Зарегистрироваться» button could not wrap or shrink, so below about 560px it ran past the card, its label was cut off and the page scrolled sideways. Below 640px it now sits under the text at the card's full width; wider windows keep the same row. `tests/e2e/specs/home-guest-card.spec.cjs` measures this from 320px to 1440px in both themes.
- KinoGo and Ex-FS play again. The balancer behind them moved to `api.femd.ws`, and every domain it has left answers embeds with HTTP 422 and an empty page. The sites themselves kept working because a script of the balancer's own rewrites the address on their pages; the extension read the old address from their HTML and opened it as it was. Addresses on a domain the balancer has left now open on its current one. The extension also reads that script, as text and never as code, at most once an hour, so the next move needs no release: a frame refused in the meantime reopens from the new domain at once, and if the balancer has not moved, the same provider's next source takes over. On a domain not yet in the manifest a film still plays, but through the balancer's own player, because the extension's frame scripts do not run there.
- HDRezka plays again. Its stream was redirected to a CDN server that the extension's lists did not name, and the resolver frame's security policy blocked it. Any server directly under `stream.voidboost.one` is now accepted, so the next new one needs no release, and addresses anywhere else are still refused.
- AnimeGo plays in the extension's own player again. Kodik's CDN now redirects each manifest to the server holding it and the HLS transport accepts no redirects, so every episode fell back to Kodik's slow frame, and a viewer waiting for it could be moved on to an unrelated Rutube upload. The final address is now read first, and a redirect off the approved hosts drops that quality.
- «Смотреть» takes one press. A provider frame's player fetches nothing until its video is told to play, so KinoGo and Ex-FS stopped at their play button after every start, and KinoGo did again after «Следующая». The frame is now told to play once per source request and after an episode change; it stops at a refusal or when the viewer touches the player. Watch rooms and broadcasts start the media by their own rules and are left out.
- «Смотреть» no longer stays on «Поиск источников…» for good. Pressed before any source had confirmed the film, it gave up without saying so. It now waits for the availability check, and if no source has the film the player says so and offers a retry. It also no longer waits up to 10 seconds for every source: it starts as soon as no source still being checked could outrank the best one found. In a real browser, a film went from the press to a moving picture in about 4 seconds.
- VidSrc is tried last, and a last source of VidSrc no longer takes the start. It is the one source offered without an availability check, it does not answer from some networks, and a failed run could end there and be remembered, which cost about 17 seconds on the next start.
- Choosing Rutube after Seasonvar opens the extension's own player and starts it. Seasonvar left a guard on the player cleaner tied to its own request, and the guard refused every later video, which then sat paused with the browser's own controls until the page was reopened.
- «Следующая» on Seasonvar opens the next episode at its start. After a resumed episode it opened at the position read while preloading that one.
- A hidden window no longer counts against a source. Chrome loads no media for a hidden page that has played nothing yet, and a source still coming up in a covered window could time out, record a failure that lowers its place in the order, and hand over to the next one. The wait now runs only while the window can be seen.
- A title on KinoGo no longer opens where the last one stopped. KinoGo's frames all sit at one address and name the title in a parameter, so every title and episode shared one saved position: after a series was stopped at 10 minutes, The Simpsons opened at 9:56. Each title and episode now keeps its own.
- KinoGo keeps track of an episode opened with «Следующая» or «Предыдущая». Its player makes a new video element for each episode and the position stayed with the first one, so later episodes saved nothing and the film page's watch progress stopped updating. An episode watched earlier now resumes at its own place, and one not started opens at its start.
- The navigation bar no longer jumps sideways while a page loads. The account block took no space until the page had read the session, so the first page after signing in from the popup moved the bar twice (105px and then 39px on the search control), and a guest's bar moved on every load (92px). The block now paints in its final shape: the sign-in button for a guest, the account menu for a signed-in user, with the saved name, then the profile the popup keeps, then the session's own copy of it. A saved name no longer expires after a week, because even an old one is closer than the session's copy. The games button also has its place from the first paint, where it used to move the bar by 44px on every load, and Settings no longer renders the bar before the session is known.
- A film opened from Home opens much faster the second time. Home films were never kept in the local cache, because only verified films were, so every open waited for the session check, Firestore and TMDB. They are now kept in this browser only and still count as unverified, and a card clicked before it learned its Kinopoisk ID uses the same cache when the browser already holds the mapping. In the browser rig, with 200 ms added to every request, the title appeared after about 285 ms instead of about 1400 ms.
- The first open of a film from Home no longer waits for Firestore before asking TMDB, which saved about 410 ms in the same test (about 950 ms instead of about 1360 ms). A community-rated film with no local copy now spends one TMDB request it does not use.
- The film page no longer shows «Неизвестный фильм» from a record that holds only parsed ratings. Such records share a key with the film cache. The page now treats them as no film, and their ratings survive when the film is saved over them, so they are not parsed again.
- The first page opened more than a day after the last one keeps the account menu. A session copy older than 24 hours used to be cleared before Firebase could answer, so the bar went to the sign-in button and back (53px each way). With another tab open, the new page could stay without the account menu altogether. Firebase now decides whether the session is still good, and a sign-out that arrives during a running update of the account block is no longer lost.
- The Save and Reset buttons on Settings no longer move by 58px and 114px while the page loads. The markup can hold only one language and the page translated itself after `chrome.storage` answered, so in any other language it painted English and then widened the buttons, on every load. Settings now translates before its first paint, from a copy of the saved language in `localStorage` that `I18n` keeps in step with `chrome.storage.sync`, and opens the section it was left on at the same moment, because a long section opened a frame late took the footer out of view. The first paint comes about 30 ms later in exchange. The first load after this update, or after the language changes on another device, can still correct itself once.
- English can be chosen with the mouse on Settings. The language list opened downward under the footer, which covered the lower option in any window shorter than about 950px, at any scroll position, so only the keyboard could reach it. The list now opens upward at every window size, and its arrow points the same way. The closed list also no longer lets the section scroll by 17–26px. `settings-language-list.spec.cjs` clicks both options at five window heights in both themes.
- Saving a rating on the film page shows that it is running: «Сохранить» turns into a spinner of the same size, and the dialog cannot be edited or closed until the write settles. A double press now writes once. A failed save used to be silent unless the review section was open; it now shows a message, keeps the chosen rating and can be retried from the same dialog.
- The film page's rating dialog opens at once with the rating the page already knows, instead of waiting for Firestore with no feedback. The choice stays locked until the read confirms it, with a hint if that takes long. A failed read no longer shows a known rating as empty, which could then erase its comment, and a late page refresh can no longer change a star already chosen.
- Home no longer flashes the Films section on load for signed-in users. «Ваша активность» took no space until its data arrived, so the section below came into view and was pushed back out. The block now holds its height from the first paint, and card placeholders match the real card height on every Home grid at any display scale (at 125% they were 0.25px short on every row).
- A guest's Home no longer pushes the Films section down by 146px while it loads. The sign-in invitation took no space until Firebase answered, so on every guest load the section painted in one place and moved moments later; the browser's own shift report rarely mentioned it, which made it look occasional. The invitation's place is now held, unseen, from the first paint, and the invitation itself still shows only once Firebase confirms a guest. `nav-first-load.spec.cjs` now fails if Films moves.
- The sections below the Home slider no longer move by 6px when its page dots appear: their row now holds its height from the first paint.
- Choosing a release no longer hides the list while it connects, so a slow swarm can be abandoned by choosing another release. Reopening the panel within 10 minutes keeps the results and filters instead of searching again.
- Quality filters follow what a release name actually states: `UHD BDRip 1080p` is under 1080p rather than 4K, and sizes typed in Cyrillic or given as a frame size are recognized. Rips with no stated size (`BDRip`, `HDRip`, `DVDRip`) now appear under SD instead of under no filter. Finding 4K releases filed under TV categories needs the next MediaPlayer Suite.
- Deleting a download closes this page's player for it first, and a failed deletion now says the file is busy instead of talking about pause and resume. Removing the conversion jobs that keep the file busy needs the next MediaPlayer Suite.
- The browser rig's sign-in now waits for what it promised. Its waits returned at once, because `page.waitForFunction` takes a returned promise as a truthy answer, so journeys started before the personal preview and name were saved, about 400 ms later. Every signed-in journey now starts with the auth token, Home cache, preview and name saved, as a returning user's does. The one test that relied on the race is gone; a page opened with no saved name is still checked, without a race, by `nav-first-load.spec.cjs`.
- `tests/dropdownContract.test.js` passes again, and its style ownership checks run for the first time since 1.3.7. It still demanded the custom dropdown shell on Collection, Watchlist, Favorites and Ratings, which moved to native selects enhanced by `SortControl` in that release, and it stopped there. It now checks those selects, fails if the shell comes back, and extends the ownership rule to `.sort-control`. `npm test` now runs it through `pretest`; before, only `npm run test-dropdown-contract` did, which is why the failure went unnoticed.
- Signing out while Collection is open now shows the sign-in message. The page called a method that does not exist and stopped before showing it. The message also replaces the empty state instead of appearing next to it, and the old count is cleared. `collectionPageState.test.cjs`, now part of `npm test`, covers this and checks that Collection, Ratings and Bookmarks call no missing methods.
- Esc on the source list closes only the list. It also closed the player and stopped the film, because the key went on to the page's dialog stack.
- A source that refuses to play no longer leaves a black player. A provider answering with an HTTP error and an empty page still fired the frame's load event, so the player called the source ready and showed nothing, with no error. The frame now reports it from inside, and the player says the source is unavailable and moves on to the next one. The move on from VidSrc also works now: its failures were reported under its embed address instead of its name in the source list, so the page stayed on its error, and «Повторить» bypassed the list. A page with anything in it is left alone, since a challenge can still recover by itself.
- Changing source keeps the episode. A KinoGo or Ex-FS frame opens on its own first episode and was never told otherwise, so S1E2 became S1E1, sometimes under a header still saying S1E2. The player now moves the new frame to the episode and ignores its report of the first one meanwhile. If the source cannot open that episode, it says so instead of playing another one under its name. The same applies to «Смотреть» resuming a later episode, which went through the same path.

### Refactor

- Favorites, Watchlist and Watching now open Bookmarks. No link in the interface has led to these pages since February and Bookmarks replaced them, so an old link lands on the matching Bookmarks filter, and their code and styles are gone. `list-pages.spec.cjs` checks the old links in the browser rig. Nothing is deleted from Firestore.
- Removed the controls the extension added to external movie sites, which had not been developed for a long time: the poster button on HDRezka, Kinopoisk, IMDb, KinoGo, ZFilms and Ex-FS, the favourite and rating items in Ex-FS's menu, and the automatic swap of KinoGo's own player for the extension's. Their content scripts, stylesheet and service-worker handlers are gone, along with the `zfilms-hd.by` host permission, which nothing else used. Ex-FS, KinoGo and HDRezka stay available as video sources through their own parsers, and ratings and bookmarks inside the extension are unchanged. Nothing is deleted from Firestore: films those buttons saved stay in the old `watchlist` collection, which Bookmarks does not read.
- Removed the rating dialogs from Search, Favorites, Watching and Watchlist, which nothing could open. Search's `?sourceUrl=` view, the one route left into that code, no longer offers rating or editing a rating; deleting one there is unchanged. Favorites cards lose their inert «Изменить оценку» menu item.
- Removed the CSS the old custom dropdown shell left behind when Collection and Ratings moved to native selects in 1.3.7: their page-scoped `.custom-dropdown` and `.dropdown-*` rules, `.filter-select-hidden`, and the `.custom-dropdown.open` state nothing sets. The Settings language list, the shell's only user, keeps the shared rules and its `active` state. Nothing changes on screen.

### Docs

- [`docs/TASKS.md`](docs/TASKS.md) lists what is still open after this work: the checks to run first, bugs users can see, rig reliability, what has not been seen outside the rig, and possible cleanup.

</details>

<details>
<summary><strong>1.4.10</strong> — Torrent search finds films it used to miss, with MediaPlayer Suite 0.1.4</summary>

### Fixes

- Torrent search finds far more films through MediaPlayer Suite 0.1.4: it also looks in the anime and "Other" tracker sections, so films such as «Ариэтти из страны лилипутов» are no longer reported as missing, and keeps releases whose Russian title was stripped by the indexer when their year agrees. Films named after a year, such as «1917», are found too.
- The popup and the Updates settings no longer offer an older version (for example "1.4.5 ready to install") after a newer build is already running. The stale update is dropped, and an unfinished updater journal for that older version is closed instead of reloading the extension for it.
- The torrent panel now keeps the result of a finished search. A background download check used to replace «Для этого фильма раздачи не найдены» or a search error with «Сохранённых загрузок для этого фильма нет», which hid what the search had actually returned.

</details>

<details>
<summary><strong>1.4.9</strong> — Live shows on the film's real length, resizable from the end</summary>

### Features

- Live admin: the film and episode length is editable when a show is planned; the catalogue value only pre-fills the field and is shown as «по каталогу N мин».
- Live admin: a show's length can be changed from its end. Drag the right edge of a block in «Программа эфира» (it snaps to 5 minutes, stops at the next show and keeps at least 5 minutes), press Alt+arrows on a block, or type the end in the «Конец» field, which is no longer read-only and also works for a new show. The start never moves on a resize, and the inspector shows the extra time after the video as a margin.

### Fixes

- Live: a movie on air no longer flashes the movie page before the player appears. The embedded page switches to the player-only layout before its first paint (`broadcast-boot.js`) and shows the player shell with its loader right away; the Live frame behind it is black instead of the theme background.
- Live: the movie player fills the whole frame without an inner scrollbar. In broadcast mode the player body has no padding or reserved scrollbar gutter, the picture stretches to the frame instead of a 16:9 box taller than it, and the source toolbar is a thin strip above the picture.
- Live: a YouTube video that runs out no longer freezes the programme on «Пауза». The pause the player makes at the end of a video (and «play» on its end screen) was sent to the channel as the admin's pause, which holds the whole schedule; the end is now ignored both in `player-cleaner` and on the live page. A pause already stuck in the last seconds of a YouTube video is released once when the admin opens the live page, so the show ends and the programme moves on.
- Live: a film whose file is longer than its catalogue length no longer ends early (e.g. 1:43 in the catalogue, 1:48 in the player). The player reports the real length of the file, and the first admin whose player loads the film stores it once per show (`movie.durationMeasured`, checked inside a Firestore transaction, so other admins write nothing). A longer file extends the show and its slot, moving overlapping later shows; a shorter file keeps the catalogue length. Lengths far from the catalogue one (adverts, wrong files) are ignored. A shorter or equal file writes nothing, so switching to a longer source later still extends the show once. Firestore rules allow the new field.
- Live: a planned film or episode is no longer cut off at its catalogue runtime inside its slot (e.g. at 1:43 although the slot was stretched to 1:50). Until the real file length is known, the slot end or the player's own end of media ends the show, and seeks may go past the catalogue length up to the slot. The live clock shows the length of the file this page actually plays.
- Live: the programme follows the film after a seek. The show on air is drawn from where its playback began (a seek moves it, a pause slides it) in the public programme and on the admin track, so the now-line marks the film's own position. For a running show the admin form uses the same clock: the start is read-only, the end and length count from where the film began, and the show can only be resized, not moved (seek it in the player instead).
- Live: the admin can always resume a paused show. A play press on a paused channel is published at the channel's pause position even when the admin player drifted from it while paused; before, the press was pulled back and the show stayed paused.

</details>

<details>
<summary><strong>1.4.8</strong> — Actors' age, Halloween hat, Live autostart and security hardening</summary>

### Features

- Movie page: actor cards on the Actors tab show each actor's age at the film's release. `ActorAgeService` resolves birth dates cheaply: only when the tab is opened, one batched `/v1.4/person` request (`id` + `birthday` fields only) for all uncached cast members, and a permanent per-person cache in `chrome.storage.local` (`actorBirth:{kpId}`; unknown dates are retried after 30 days, failed or quota-limited requests are not cached). Age is exact when the world premiere date is known, otherwise the year difference. Actors without a Kinopoisk person ID show no age.
- Halloween logo: the carved-pumpkin mark now wears a witch hat tilted to the left (deep violet cap with a logo-colored rim, ember band and star). The hat cuts a clear gap out of the clapper, and the whole mark is scaled to about 84% to make room for it. Each logo instance gets its own mask id; the new `--season-hat` token lives on the season root.

### Fixes

- Live: opening or reloading the broadcast starts playback at the current moment without a manual click, for the admin and for viewers. A source that has not loaded anything yet (it reports no length until played) is now started by the broadcast lock and moved to the broadcast moment once its length is known, and it is asked to start at the broadcast moment rather than at zero. A source shorter than its slot is no longer replayed from the beginning: it stops and the live page switches to the standby screen. When the browser blocks autoplay with sound, the broadcast starts muted and the existing notice points to the player's volume button, then disappears once the sound is turned on; a YouTube broadcast now detects that block at once instead of waiting on a buffering report.
- Live: only the admin can pause. Viewers no longer get the centre or dock play/pause button; a click on the picture, Space/K/J/L, the arrows, the progress bar keys and the keyboard's media keys do nothing for them, and any other pause of a viewer's media resumes it immediately (after the tab is shown again when it was hidden). The admin's pause, resume and seek still apply to everyone, but only when they come from the player's own play/pause buttons, progress bar, "Skip opening" button, playback keys or the browser's media and picture-in-picture controls, one press per command of the same kind: a play press never publishes a seek and a seek press never a pause. Anything else that moves the admin's media — autoplay or an idle source starting from zero, a provider script answering the same click with play or a jump to its saved position, a source reload — is no longer published and is pulled back to the channel; this stops the show from restarting from the beginning for everyone when the admin opens Live and from resuming right after the admin pauses it. Keyboard shortcuts now work this way even when the player was built before the broadcast clock arrived.
- Security: closed the account-approval bypass. A new `users/{uid}` document is now accepted only with `approvalStatus: 'pending'`; before, a profile created without that field was treated as legacy-approved and could write ratings, bookmarks and Random-marathon entries straight away. Bookmark, watchlist, watching and collection entries can be created only for the signed-in user and an owner can no longer re-assign an entry's `userId`. Report documents are limited to a bounded payload, and Storage no longer lets anyone write anywhere under `reports/`: only one image (PNG, JPEG, WebP or GIF, up to 5 MB) per `reports/{id}/photo.*`, immutable for clients and deletable by an admin; collection icons get the same type and size check as avatars. These rules deploy separately from extension builds. Users created before the change that still lack `approvalStatus` stay approved until the legacy fallback is removed.
- Security: the Spotify client secret is no longer shipped in the extension or kept in the repository. The Soundtrack tab now asks the new authenticated `spotifyToken` Cloud Function for a short-lived catalogue token (secrets `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` in Secret Manager; the previously shipped secret should be rotated because it remains in Git history). The backfill and cleanup scripts read the runner account from `BACKFILL_RUNNER_EMAIL` / `BACKFILL_RUNNER_PASSWORD` instead of an embedded password, and the obsolete `tests/ratingTransaction.test.js`, which signed in with that password and wrote to production Firestore, is removed.
- Player: the native player's `ended` handler called an undefined `getSavedKey()` and threw a ReferenceError each time a non-Live video finished, so the loader was never hidden. The dead calls are removed; the auto-play-next flag they were meant to set was never written and is still not written. The background display-mode listener now ignores messages that do not come from extension pages and no longer fails on a message without settings.
- Tests: `npm test` now also runs `test:security` (access-rules contract, no embedded credentials, `getSavedKey` regression guard and the `spotifyToken` handler). The stale `commentReactionConfig` assertions (renamed Cloud Function helper, new `cinemaChannel` settings read) are updated, so `test:admin` passes again.
- Telegram bot: schedule announcements are posted with the poster again. Poster links on `image.openmoviedb.com` (that host no longer resolves) are rewritten to the same file on `avatars.mds.yandex.net`, and when the poster still cannot be downloaded the bot tries the Kinopoisk ID poster before falling back to text. Poster failures are now logged.

</details>

<details>
<summary><strong>1.4.7</strong> — Illustrated achievements, 3D Rubik's Cube and steadier Live</summary>

### Features

- Mini-games: the Rubik's Cube is now a real 3D puzzle rendered with WebGL (three.js): 27 rounded plastic cubies with lit stickers, solid layers that turn on a pivot, and free rotation of the whole cube. Drag a sticker to turn its layer (including the middle slices) — it follows the pointer and snaps to the nearest quarter turn; drag the background or use the arrow keys to look around, ⟲ resets the view. Without WebGL the game shows a flat unfolded cube and stays playable with buttons and keys.
- Mini-games: the cube understands standard notation beyond the outer faces — slices M E S, wide turns (r or Rw) and cube rotations x y z (keys M E S X Y; rotations are free and do not start the timer) — and an algorithm field plays sequences such as R U R' U'. Quick key presses are queued and played in order instead of being dropped.
- Mini-games: the Rubik's Cube starts with a size picker instead of Easy/Medium/Hard: 2×2 up to 7×7, the last size preselected and reachable again from the "Кубик N×N" button. Each size gets a competition-length scramble (11 moves on the 2×2, 20 on the 3×3, up to 100 with wide turns on the 7×7), inner layers can be dragged and typed in SiGN notation (2R, 3Rw), and slices are offered only on odd cubes. Scrambles no longer turn the same axis three times in a row, finished times show hundredths, and each size keeps its own record and last 50 solves with Ao5/Ao12; the 3×3 keeps the existing best time, while records of the former Easy and Medium modes are no longer shown.
- Achievements: badges can carry an illustrated scene instead of the line icon, clipped to the tier's frame face and growing with the tier. "Night owl" shows an owl in front of the moon (an owlet in a nest at I, a golden great horned owl at VII), "Streak" grows from a candle to a bonfire to an eternal flame in a golden cauldron, "Collector" from one bookmarked cassette to a lit bookcase, "Traveler" from a folded map to a plane circling the globe, "Hours" from a wristwatch to a clock tower, "Rater" from a clapperboard to a film set and a golden award statuette on a film reel, "Series" from an old TV to a binge wall of screens, "Time machine" from an hourglass to a vortex of film strips, "Perfect ten" from one star to a golden "10" in fireworks, "Merciless" from a red pen to a gavel cracking a film reel, "Classics" from a sepia film frame to a black-and-white picture house and an art-deco movie palace, "Anime" from a sakura branch past a torii gate to Mount Fuji under the rising sun, "Cartoons" from a crayon sun to a cartoon castle under a rainbow, "Genres" from one theatre mask to a spotlight ring of genre props, "Actors" from a headshot to a soloist in the spotlight and a star on the Walk of Fame, "Directors" from a megaphone to a golden director's chair on set, "In progress" from a quarter-filled play ring to a full ring of screens, "Curator" from one labelled film box to a gallery of framed posters, "Filler" from one film reel to an open treasure chest spilling reels, "Reviewer" from a quill and a sheet to a laptop under flying stars, "Writer" from an open book to a great glowing book with pages taking flight, "Voice" from one heart to a giant heart over a cheering crowd, "Generous" from a small gift to a balloon dropping gifts, "Marathoner" from a small movie wheel to a golden wheel on a stage under spotlights, "Provider" from one disc to a projector beaming to a full house, "Showcase" from one pinned poster to a lit display case, and "Tenure" from a tear-off calendar page to an anniversary cake. The one-off "First step", "Full spectrum" and "Halloween" show a flag on a sunrise summit, a rainbow of ten score bars and a glowing jack-o'-lantern. Every achievement now has a scene; an icon without one would still fall back to its line glyph.

### Fixes

- Live programme: a paused scheduled show stays on air across later planned starts. Resuming or rewinding preserves the remaining source runtime and atomically postpones overlapping shows, keeping their durations and playback positions; available gaps absorb the delay. Viewers see the postponed programme during the pause without database writes, and old shortened reservations recover enough time for the full source when playback resumes.
- Live controls: fast pause/seek and resume/seek sequences retain the requested playback state for movies and YouTube, including delayed snapshots and writes. Pause is sent immediately and holds the admin's player at a scheduled boundary until acknowledged; stale end-of-video reports after rewind or during pause cannot close the active show.
- Live startup: joining or reloading an admin's player cannot restart the shared show from zero while metadata or the initial seek is loading. Timeline controls wait for local playback alignment, and delayed programmatic seek/play/pause events are consumed as acknowledgements. Guests, viewers and secondary admins join the existing movie or YouTube position without changing other clients.
- Profile images: Storage rules published to `movielistdb-13208` on 2026-10-27 now restrict avatar and banner uploads to nonempty PNG/JPEG/WebP/GIF files up to 5 MB, with writes and deletion limited to the owner. The active server rules were read back and matched against `rules/storage.rules`.

### Docs

- `npm run vendor:three` rebuilds `libs/three.rubiks.min.js`, the committed three.js subset the cube loads only when it is opened.

</details>

<details>
<summary><strong>1.4.6</strong> — Live series episodes, KinoGo and Ex-FS playback and voiceovers</summary>

### Features

- Live programme series are scheduled one episode at a time: choose a season and episode from the existing TMDB catalogue, use that episode's fixed runtime, then explicitly add the next episode at the previous show's end. Unknown runtimes must be supplied, unreleased episodes are unavailable, and occupied slots offer the next free time without shifting other shows. The public programme identifies each episode. Playback receives the scheduled season and episode independently of personal watch progress; unsupported or unconfirmed source selections show an unavailable state instead of choosing another episode. Existing movie and YouTube entries remain compatible.
- The live page keeps the next screening below the player during playback and intermissions. Every viewer, including guests, can expand today's programme, see finished/current/upcoming screenings and filter to “Now and next”. The list uses the existing public schedule subscription, follows the viewer's local day and time zone, handles screenings across midnight, and distinguishes loading, empty and unavailable schedules without interrupting playback.
- YouTube broadcast titles open the current video on YouTube in a separate tab, keeping the shared screening playing. Catalogue movie titles continue to open their movie details page.

### Fixes

- Live series on KinoGo and other native-bridge sources no longer close as "unconfirmed" while the provider frame is still loading. The host now resends the scheduled season/episode request until the frame acknowledges it, retries while the provider selector is not ready, shares one request between concurrent confirmations, and gives up only after 20 seconds. A confirmed episode now also releases the paused broadcast clock when the provider frame reloaded during confirmation, so Play no longer snaps back to pause.
- KinoGo and Ex-FS episodes start again inside the extension player. Their Allplay balancers now attach the stream only from the provider's own play control, so the extension's play button stayed on a one-second placeholder (0:01 / 0:01); our controls now start playback through that control. The new `stloadi.live` balancer is recognised for referer rules, content scripts and source priority, so its players no longer show "content not found".
- Ex-FS and KinoGo voiceovers appear in the player's Audio menu again. Switching a voiceover resumes playback at the same position after the provider reloads the stream.
- The player progress bar is visible again inside Allplay balancers, whose CSS reset collapsed the bar to zero height while it still reacted to the mouse.
- The live planner now includes the prototype's full-day overview with scheduled-show thumbnails and a draggable, keyboard-accessible viewport, synchronized with timeline scrolling. The custom zoom menu also offers three hours; zoom scales to the actual pane width on narrow screens.
- Episode schedule writes were rejected by the previously published Firestore allowlist. The updated episode rules were deployed to `movielistdb-13208` on 2026-10-26 and their published source was read back and matched against the local rules. Publication was limited to Firestore rules; no schedule documents were created or changed for verification.

</details>

<details>
<summary><strong>1.4.5</strong> — Live programme planner, our player for YouTube, profile activity calendar</summary>

### Features

- «Эфир» now has a full-day programme editor (00:00–24:00, local time) with a custom calendar, viewport-aware 24/12/6-hour zoom menu and catalogue/YouTube sources. New blocks use the full source duration, without rounding up to minutes, and can only be moved; the end is calculated automatically. Existing reservations keep their exact length when moved. Known source durations are read-only; an unknown duration must be supplied before adding a show. Blocks can pass across other shows; occupied drops roll back. Concurrent schedule edits are checked against a shared revision and stale entries are rejected. The updated `rules/firestore.rules` were deployed to `movielistdb-13208` on 2026-10-25 and the published source was read back and matched against the project file; no data migration was needed.
- The live page shows the approved MovieList TV standby artwork in gaps, after an early video ending, and when no programme is scheduled. The next real show has its start time and countdown; an empty programme has no artificial timer. Scheduled player seeks and pauses use a separate playback clock and keep programme boundaries fixed.
- Movie page YouTube videos (trailers and the official YouTube source) now open in our movie player instead of YouTube's: `PlayerConfig.buildYouTubePlayerUrl()` points them at `src/pages/live/youtube-player.html` in a new standalone mode, which starts on its own (muted if the browser blocks sound), sends no «Эфир» messages, leaves Esc to the trailer dialog and hides the series arrows. Outside the extension the plain wrapper embed remains the fallback.
- Profile statistics: the monthly ratings bar chart is replaced by a GitHub-style daily calendar for the last 53 weeks — weekdays on the left, months on top, brighter cells for days with more ratings, a per-day tooltip and a «Меньше/Больше» legend, all within the neutral palette.
- «Эфир» YouTube plays in the same player as movies: the new `src/pages/live/youtube-player.html` mounts the shared movie player (`player-cleaner.js`) over a `YouTubeMediaElement` — a `<video>` stand-in that drives the YouTube IFrame API (play, pause, seek, volume, mute, speed) and turns its telemetry back into media events. The broadcast lock is the movie one (`BROADCAST_STATE`): viewers cannot pause or seek, the admin's pause, seek and resume become the shared timeline. Volume, mute, speed and fullscreen stay personal, and the volume is the movie player's saved one. YouTube's own chrome is gone: `controls=0`, `disablekb`, `iv_load_policy=3`, `fs=0`, a click shield and a taller cropped player box hide the title bar and the bottom «More videos»/share/logo strip. While paused, cued or ended, the video's cover image hides YouTube's pause overlay, which the API cannot switch off. The subtitle menu lists the video's YouTube caption tracks (IFrame API `captions` module, exposed as the stand-in's `TextTrack`s); YouTube draws the chosen track, so the player's subtitle look settings do not apply to it, and the crop is lifted while captions are on because YouTube pins them to the bottom of its box. Quality stays automatic, because the IFrame API no longer honours `setPlaybackQuality`. Fullscreen takes the whole player page, so the YouTube picture under the controls goes fullscreen too instead of a black screen. This replaces the live page's own YouTube command sync described under Fixes; the wrapper's paused-scrub reports now feed the movie player.
- «Эфир» YouTube auto-end: on a pasted link the admin page loads the video in a hidden probe player and fills its length from `getDuration()`. It marks streams as live and reports deleted, age- or region-restricted and non-embeddable videos. A video published without a length still ends by itself: the admin's live page stores the player-reported length in the channel (as movies do), and the player's end ends the show locally as a fallback. Live streams (flagged, or reporting more than YouTube's 12-hour upload cap) are not ended from inferred source runtime; scheduled slots still end at their reserved boundary. The admin page also probes and stores the length of any on-air or scheduled YouTube show that still has none, so its «Сейчас в эфире» card switches to «Показ завершён» (and hides «Остановить») when the video ends, even with no live page open. The wrapper `public/player/embed.html` gained `SET_VOLUME`, `SET_RATE`, `SET_CAPTIONS` with a `CAPTIONS` track list, the loaded fraction, a `probe` mode and the `isLive` flag.

### Fixes

- The broadcast grid fits the admin pane when it is first opened or changes width, and source previews keep large poster images inside their card without pushing the time editor off screen.
- Player keyboard volume: ↑/↓ change the volume step after step again, for every source. The shortcuts wrote `video.volume` directly, and the player's volume controller put its own intended level back on the next `volumechange`, so only the first press counted; ↑/↓ and M now go through the controller and are remembered like the slider.
- Movie player broadcast lock: an extension page embedded in «Эфир» can now hand the live page's clock to its own player. Before, `player-cleaner.js` required a `BROADCAST_STATE` message to come from the parent window and, at the same time, from the page itself, which an embedded extension page could never satisfy.
- Telegram announcements: the bot uploads supported posters from trusted image hosts and falls back to text when a poster is unavailable or rejected. Escape movie text and bound message/caption lengths to prevent formatting and length errors. Both local and Vercel handlers share the sender; the published Moscow-time caption format is preserved. The backend is deployed separately from the extension.
- «Эфир» YouTube broadcast sync: admin pause, resume (across YouTube's `PAUSED` -> `BUFFERING` -> `PLAYING` transition), progress-bar clicks and drags, and paused seeks publish reliably to the shared channel timeline without dropping actions queued during an in-flight Firestore write, while viewers and passive secondary admin tabs pause, seek, and resume in place without seek loops or unmuted-autoplay deadlocks. The deployed `public/player/embed.html` wrapper also emits paused scrub updates so viewers align even while staying paused.

</details>

<details>
<summary><strong>1.4.4</strong> — service definitions on upgrade, hub restart after self-update, release mirror check</summary>

### Fixes

- MediaPlayer Suite 0.1.3 applies service wrapper changes on upgrades: an existing installation now gets the MediaPlayer service XML rewritten from the release template when it differs, and FlareSolverr's definition refreshed (and the service restarted when running). Before, upgrades kept the original XML, so the 0.1.2 midnight log-rotation fix reached only clean installs and migrations.
- MovieList Hub offers «Перезапустить хаб» after it updates itself: the running window keeps the previous version in memory, so it now shows «Обновлён до …» and restarts into the installed copy, which waits briefly for the old window to release the single-window lock.
- Release: the update-mirror check retries for about a minute while Firebase Hosting still serves the previous release right after a deploy, instead of failing the release with «Published metadata differs»; the unpublished 1.4.3 build stopped at that check.

</details>

<details>
<summary><strong>1.4.2</strong> — MediaPlayer update progress, slow-link downloads, midnight service fix</summary>

### Fixes

- MediaPlayer updates finish on slow connections: the maintenance broker's download deadline follows the installer size (about 48 KB/s, 30 minutes to 6 hours) instead of a fixed 30 minutes, a 60-second idle timeout catches stalls and retries resume with HTTP Range. The hub applies the same policy to its own downloads and waits for the broker as long as it keeps reporting progress (it stops after 20 silent minutes) instead of a fixed 45 minutes. This takes effect with MediaPlayer Suite 0.1.2; a 0.1.0/0.1.1 broker still has the old limit for the download of 0.1.2.
- MovieList Hub and Settings show the real MediaPlayer update phase and download progress («Загрузка: 192 из 463 МБ (41%)», «Установка в фоне…», «Ждём окончания просмотра…») instead of «Установка… Подтвердите запрос Windows», which the background maintenance service never shows.
- MediaPlayer Suite 0.1.2 no longer stops at midnight: WinSW 2.12 crashed in its time-based log rotation and left an orphaned server holding port 3000, so every restart failed. The services rotate logs by size only, and the server exits when its service wrapper is gone so Windows can restart it.
- Browser regression tests pin the Chromium UI language, so the English CI runner sees the same Russian interface as local runs.

</details>

<details>
<summary><strong>1.4.1</strong> — MovieList Hub, MediaPlayer install and automatic updates, torrent series, achievements</summary>

### Features

- Add achievements: 30 achievements (26 with up to seven tiers, four one-off or secret) for ratings, variety, watching, lists, reviews and reactions, the movie marathon and the profile. The profile now has «Обзор» and «Достижения» tabs under the header (`?tab=achievements` opens the second; the old `src/pages/achievements/` address leads there). Achievement points grow with the tier (10, 25, 50, 100, 200, 350, 500; one-offs 100) and set a profile rank I–VII (Новичок to Легенда) shown as a metal frame around the avatar in the same style as the badges (each rank adds a distinct shape: inner band, notches and rivets, laurels and ruby, wings and side gems, crown, rays; a dark outline keeps pale metals visible on the light theme, the photo meets the metal without the page-colored border, and the rank is also written in the header metadata for screen readers); the top rank needs 90% of all points, not every tier. The tab shows the rank with progress to the next one, overall progress, filters, cards grouped by category and a dialog that pages through every tier; «Обзор» keeps a showcase of the rank and the six highest badges. Badges use the approved medal-and-shield frames (I–VII: bronze to legend, laurels, wings, gem, crown, ribbon) with a line icon per achievement and the clapperboard for «Оценщик»; unearned tiers appear in grey. Progress is counted on the owner's client from data readable to them and stored on the user document as `achievements` and `achievementPoints` (validated in `rules/firestore.rules`); other users see that snapshot. The owner's profile refreshes it at most every six hours, the tab on every open. Unlock dates start from the first sync. «Есть у N%» comes from the new `aggregateAchievementStats` Cloud Function, which diffs tiers on every user write into `achievementStats/global` (users per tier and participants, readable to signed-in users); a tier not yet counted shows no share. Rules and the function are deployed. Logic lives in `src/shared/achievements/` and `functions/achievementStats.js`, with `tests/achievementEngine.test.mjs` and `functions/tests/achievementStats.test.cjs`.
- Add torrent file selection and episode-aware series playback through the local MediaPlayer, with distinct saved downloads for each selected file and compatibility with older movie-only installations.
- Discover embedded audio and subtitle tracks in the shared player settings. Audio changes preserve the viewing position and paused state; supported text subtitles become available when the file is ready for extraction. Bitmap subtitles are identified as unsupported.
- Save torrent-series progress through the canonical playback controller using the full media duration, so the end of a growing HLS buffer cannot falsely complete an episode. Preserve original video dimensions during fallback conversion instead of silently reducing large sources to 1080p.
- Detect the installed MediaPlayer Suite automatically when the integration is enabled. Keep manual folder selection as a fallback and discard late connection results after the integration is disabled.
- Select, preview, save or cancel the MediaPlayer film/episode download folder in Settings. Persist it in the local service, retain existing download locations, validate service access and disk space, and offer an explicit original-user permission grant after a Windows access denial.
- Add independent signed updates for the Windows updater and an already installed MediaPlayer Suite, with separate automatic-update switches (on by default) and version/status controls. Suite maintenance waits for playback, preserves configuration and database state, and rolls back failed activation; older installations require one manual Setup migration.
- Turn `MovieListSetup.exe` into MovieList Hub, the single Windows entry point. Its WebView2 window uses the extension's own `theme.css`/`tokens.css` and follows the Windows light/dark setting. On a clean machine it downloads the latest signed extension (signature, size and SHA-256 checked) into a chosen folder, registers automatic updates and walks through the one-time Chrome «Load unpacked» step. It shows installed and latest versions of the extension, MediaPlayer Suite and itself, installs or repairs the Suite from the signed component catalog through the Suite's interactive Setup (legacy installs below user-owned folders get the migration path), and updates itself. Running a newer hub upgrades the permanent copy and adds a Start-menu shortcut; afterwards it only runs in the background when the extension calls it. The extension still decides when the extension updates. Settings gain «Установить» / «Восстановить установку» for the Suite and «Сбросить ошибку» for a failed component operation.
- Release: `scripts/suite-release.cjs stage` uploads a locally built MediaPlayer Suite installer to the `suite-v<version>` prerelease and pins its version, build, size and SHA-256 in `release/suite.json`; the release job downloads it only when it is newer than the published catalog, verifies it against git and signs it into `components.json`, so the Suite ships from the GitHub release without building it in CI.
- On Windows, extension pages show a small non-modal «Установите MovieList Hub» notice when the host is missing, unregistered or registered for another extension, and «Обновите MovieList Hub» when the installed hub cannot install MediaPlayer. «Скачать MovieList Hub» downloads the latest `MovieListSetup.exe` from GitHub and shows how to finish; «Позже» hides the notice for a week. Transient host errors never trigger it, and the popup never shows it.

- Home: signed-in users get a «Потому что вы оценили «X»» row built by `RecommendationService` from their most recently added rating of 8 or higher (read newest first through the indexed `userId` + `createdAt` query; recommendations they already rated are removed with one batched lookup; one request per user and language per page view; up to 12 picks, trimmed to complete rows for the current 6/4/3/2-column width so the last row is never half empty; the row stays hidden when nothing resolves). Discovery cards they have already rated carry a «★ N» badge in the top-right corner, clear of the Kinopoisk/IMDb badges; it also appears on cards whose Kinopoisk ID is resolved after render, and each ID is looked up once per page view.
- Rated page: a «Моя оценка» filter (9–10, 7–8, 5–6, 1–4, not rated by me) that loads every page before filtering and never replaces the default first-screen cache, and the filters are mirrored into the address (`q`, `genre`, `year`, `user`, `my`, `sort`, `avg`), so a filtered view can be shared or reloaded; address values override the saved ones.
- Random movie: the collapsed configuration header shows a one-line summary of the active filters, and an empty result offers one-click fixes (votes from 1 000, rating from 6.0, any year, clear genres and countries) that save the change and roll again.
- Random movie: «Не предлагать оценённые и недавно выпавшие» (on by default, remembered per browser) uses at most three Kinopoisk draws per roll to skip movies the signed-in user has rated (one batched lookup per new title, remembered for the page view) and the last 30 results, falling back to the last draw when nothing new turns up; a failing later draw keeps the movie already found.
- Random movie: the `R` key (matched by physical key, so it works on the Russian layout too) rolls again; it is ignored while typing, with modifiers or auto-repeat, during a roll and while the pool or marathon dialog is open. The card's existing reload button names the shortcut («Найти другой фильм (R)»).
- Rated page: the rating dialog names each score on the scale («Ужасно» … «Шедевр») and announces it with the slider value; a grid / list switch (remembered per browser) shows compact rows of about 114 px: a small poster, title with year, genres and a one-line description on the left, ratings and the rater in a fixed-width right column that lines up on every row, clear of the card menu; the raters popup leaves the row, is opaque and stays above neighbouring rows and their menus; on phones genres and the description are hidden. Series get «Оценить серии на странице сериала», a link to Movie Details, which keeps episode scores limited to released episodes from the TMDB catalog; the title dialog still never reads or writes episode ratings.
- The profile rank frame can be turned off with «Показывать рамку вокруг фото» in the rank card; the choice is stored as `showRankFrame` on the user document (validated in `rules/firestore.rules`, deployed) and hides the frame for every viewer. The navbar avatar shows the signed-in user's frame too: the profile publishes `navRankFrame` ({uid, level}) to `chrome.storage.local`, so other pages draw it without reading Firestore; it appears after the profile has been opened once. Arrows beside the frame in the rank card let the owner pick any reached rank's frame; the choice is stored as `rankFrameLevel` (1–7, validated in the rules) and used on the profile avatar, for other viewers and in the navbar, while picking the current rank clears it so the frame follows future ranks.

### Fixes

- The «Что нового» dialog opens only on full extension pages, no longer automatically in the popup.
- Rated page: with the «Моя оценка» filter the filter panel grew to three rows on wide screens; it now uses five columns from 1200 px, so search and the four filters share the first row and sorting and the rating range the second.
- Random movie: the result poster no longer falls back to the blurry app icon when the API poster URL is missing or fails the `PosterUrl` host check; the card tries the API URL, then the Kinopoisk poster by ID (as the marathon does), and only then the icon. A rejected host is reported once in the console.
- Home: a discovery section that comes back empty now offers «Повторить» next to «Нет данных». The seasonal banner takes its link from the season definition in `SeasonalThemeService`, so a future season no longer inherits the Halloween horror catalog link.
- Random and Rated pages: the tab title is translated, and `I18n.translatePage` sets the document `lang` to the interface language on every page; the random page's «Повторить» button is localized.
- Correct misleading Suite recovery errors for legacy installations below user-owned folders. Full manual Setup can migrate the registered Suite into Program Files, preserve settings and film locations, and retain a protected recovery journal for a safe retry after failure.
- The profile banner no longer tiles on the light theme: the light-theme cover rule used the `background` shorthand, which reset the banner's `cover` size and position.
- Load torrent text subtitles through bounded session-validated requests and local Blob tracks so Chromium can display them. Retain subtitle choice during audio replacement, release obsolete subtitle resources, and ignore late saved-playback failures after the source changes.
- Keep component progress polling active after an earlier extension operation ends, and retry deferred Suite maintenance after playback instead of treating it as a permanent failure. Replace the updater atomically with bounded locked-executable retries and rollback.
- Preserve independent update preferences when Settings windows and the background worker save at the same time.
- Stop and dispose torrent playback when changing episodes or providers. Keep the current audio playing while a replacement prepares, and preserve playback intent across overlapping audio changes.
- Recover component updates across an expected maintenance-service restart and a healthy manual repair. Respect the installed service port, bound retained update files, and repair clean-install log permissions, original-user provisioning and failed-install service cleanup.
- Patch MediaPlayer's Zod validation dependency to reject oversized bounded request collections before excessive per-element processing.
- Updater deadlocks: a MediaPlayer operation waiting for repair (`recovery_required`) no longer blocks extension updates, and the extension no longer adopts a finished host journal, which used to show «installing» then «succeeded» although nothing was installed. When Chrome reloads into another folder, the extension now closes the host journal (`abandon`) instead of leaving it «awaiting confirmation» forever; an unconfirmed swap also expires after 24 hours and is still confirmed if the browser starts later.
- The host `status` request no longer fails for a Suite whose configuration is user-writable (legacy installs below user-owned folders); readiness then uses the default port. A configured Suite port now reaches `MediaPlayerService` instead of the fixed `127.0.0.1:3000`.
- Update state writes from the service worker and Settings pages are serialized, so one context no longer overwrites another's changes. Inputs of earlier update operations are deleted instead of accumulating, and «Открыть chrome://extensions» starts Chrome instead of failing silently.
- The Suite installer is started without a hidden pre-elevated `runas`, so Setup elevates itself and keeps the original user; a declined Windows prompt and a cancelled installer are reported separately.
- The updater version now has one source (`MovieListUpdater.csproj`), and `update.json` carries the 1.1.4 protocol floor instead of the current updater version, so a new updater release no longer forces every user to rerun Setup. `MovieListSetup.exe` is compressed: about 52 MB instead of 116 MB.

### Refactor

- Build: `npm run build` now runs `scripts/bundle-pages.js` between copying and minifying. In `dist/` it merges Home's adjacent classic `defer` scripts into `home.bundle-1.js` (40 files) and `home.bundle-2.js` (6 files), so the page requests 6 deferred scripts instead of 50; document order is kept, module scripts and `Navigation.js` (its relative `import()` calls resolve against its own URL) stay separate tags, preloads of bundled files are removed, and a file starting with `'use strict'` or reading `document.currentScript` fails the build. Sources and other pages are unchanged; the load-time gain has not been measured in the browser.

### Docs

- Review torrent playback completeness and MediaPlayer dependency advisories; distinguish patched packages, remaining advisory applicability, fixture verification and outstanding live installation/playback checks in the [integration record](docs/aegis/plans/2026-10-23-torrent-playback.md).
- Document component catalog publication, one-time Setup migration, storage ownership and the distinction between local fixture checks and installed Windows upgrade verification in the [integration record](docs/aegis/plans/2026-10-23-torrent-playback.md).
- Describe MovieList Hub, the single updater version source and the `minUpdaterVersion` protocol floor in [the updater release guide](docs/UPDATER_RELEASE.md).

</details>

<details>
<summary><strong>1.4.0</strong> — profile statistics and favorites, HDRezka source, translated Live and marathon pages</summary>

### Features

- Added HDRezka as a film source with title/year matching, fresh stream discovery through the normal browser session, shared quality and dubbing controls, and an open-site/retry action when a browser check is required. Signed links stay in memory; playback is limited to observed CDN hosts and the resolved stream directory. Series and premium streams are excluded.
- On the live page, a movie broadcast's title links to that movie's details page, so viewers can open it to rate it.
- Profile pages gain «Любимые фильмы», statistics, taste match, received reactions and marathon history. Owners pick up to 5 favorites from an empty slot, which opens a searchable list of their rated movies (best scores first), or with the pin beside a rating, and reorder them by dragging one poster onto another (touch: hold first; keyboard: Alt+←/→), which swaps the two places; they are stored as `pinnedMovies` on the user document (validated in `rules/firestore.rules`, which needs a rules deploy) and shown on every profile. Statistics cover watch time for rated films (series excluded), ratings per month for the last year, decades, and actors/directors recurring in films rated 8+. On another user's profile a taste-match card compares both users' scores and lists films both loved and the biggest disagreements. Reactions to reviews and the user's random-marathon movies get their own cards. Data comes from the ratings read the profile already makes, one batched movie-metadata read, and `in`/equality queries for reaction summaries and marathon items; calculations live in `ProfileInsights.js` with `tests/profileInsights.test.mjs`.

### Fixes

- The release workflow pins `firebase-tools@15.34.0` for the update-mirror deploy: 15.34.1 started reading service enablement through `serviceusage.googleapis.com`, which the release service account is not allowed to do, and failed the 1.4.0 release with HTTP 403.
- The «Эфир» page and the random page's movie marathon, pool and wheel are translated: their text moved into `live_page.*` and `random.pool_marathon.*` locale keys with English and Russian versions. The live page loads the locale before its first render and re-renders on a language switch; the wheel overlay is now built after the locale loads, so it no longer starts in the default language. Server-side error texts of the live channel services stay Russian. `randomMarathonContract` now checks the random stop point inside the winner's slice instead of the old slice-center formula.
- Series pages no longer lose the «Сезоны» tab on the first visit: a scraper fallback started from the partial first render no longer hides or overwrites the seasons that the complete movie already rendered.
- Random pool movies saved without a poster now load the Kinopoisk poster by id, like the marathon list. If no poster loads, the empty slot is kept so the row layout no longer shifts.
- The random wheel now stops at a random point inside the chosen movie's slice instead of always its exact center. When only one movie is left in a marathon, the wheel is skipped: the button reads «Выбрать последний фильм» and the movie is picked at once, ready to be marked as watched.
- The player drops backdrop blur from its overlays in fullscreen, aimed at stutter when a fullscreen broadcast or movie window loses focus.
- The live page pauses its own animations (the «on air» pulse, seasonal decor) while the broadcast is fullscreen, matching the movie page, which already paused them behind the open player.
- The live page now shows the left-edge «Сообщить об ошибке» handle like other pages. The report drawer now sits above its scrim instead of under it, so the form is no longer dimmed and blurred, and the page behind is dimmed with a plain scrim.
- HDRezka skips translations marked `b-prem_translator` when choosing playback, falls back to an ordinary dub, and merges duplicate translation entries. Stream failures retain their stage, closed CDN/HLS reason and HTTP error status without logging signed URLs or response bodies; CDN preparation and HLS failures have separate messages. Quality changes preserve pause when the shared player controls are active.
- Move HDRezka dubbing into the shared player settings menu and hide its duplicate toolbar selector. Dubbing changes keep the current position, pause state, and preferred translation.
- Acquire HDRezka data automatically through a shared hidden site frame when direct extension requests fail. A temporary inactive-tab fallback closes after discovery settles; it no longer leaves a service tab open, changes focus, or opens a tab for each quality switch. Concurrent pages share acquisition and interrupted cleanup recovers across worker restarts. CDN resolution stays in a separate hidden local frame with a closed policy; delayed settings updates no longer replace another menu.
- Keep HDRezka access errors recoverable during search, film discovery, dubbing and expired-stream refresh. The open-site action reuses one normal browser tab, rejected background requests stop repeating, and a successful search/details retry resumes HDRezka only while it remains the selected source.
- Allow HDRezka's observed Eleos and Ember CDN hosts in stream resolution and playback, fixing network failures when the default 480p stream uses a different server from higher-quality variants. Regression coverage exercises the default start and a quality switch across these hosts.
- Lighter GPU load during playback: the open player uses a solid backdrop instead of a full-screen blur, controls over the video no longer blur it, and page or seasonal-decor animations behind the player pause until it is minimized or closed. The live page no longer rewrites its clock and buttons every second when nothing changed, and its sound controls use a solid scrim. Removed leftover debug logs from player setup.

</details>

<details>
<summary><strong>1.3.10</strong> — Halloween season decor, official studio films on YouTube and more reliable sources</summary>

### Features

- Added a manual HDRezka playback pilot that opens captured HLS streams from a local HAR in the shared player, with a separate CDN and session-directory policy, stop/clear controls, and explicit expired-link errors. Automatic HDRezka search and source discovery are not included.

- The source rail only offers sources that really have the film: every source searches for the title in the background (with the same options playback uses, so starting it reuses the cached result) and a button appears only once its source confirms the title. While checking the rail says «Ищем фильм в источниках…», and «Фильм не найден в источниках» when none has it; «Смотреть» waits for the check instead of guessing.

- New «Официально · YouTube» source: free, licensed full-length films from film studios' own YouTube channels (Мосфильм, Ленфильм, Киностудия Горького, Беларусьфильм, Союзмультфильм and others). A result is accepted only from a verified channel on the studio allowlist, at feature length (40+ min), with a matching title and year; a complete upload is preferred over «1 серия». Plays through the extension's YouTube wrapper and is offered for films, not series.
- More reliable sources: the default and fallback order now follows each user's own last-7-day start rate and first-frame time per source (sources with fewer than three attempts stay neutral); a source that times out gets a 12-second grace period and then the player moves on automatically; every automatic switch shows «X не запустился — пробуем Y (2 из 4)», and when nothing starts the viewer is pointed to «Торрент».

- «Эфир» schedule: in the admin section a show can start «Сейчас» or «По расписанию» at a date and time in the admin's own time zone. Planned shows start and end on their own for every viewer (with a countdown before), a later start supersedes an earlier one, «Остановить эфир» also stops a running scheduled show, and the admin's player controls drive whichever show is on air. The admin sees the schedule with times, covers and status and can delete entries; finished entries older than a day are swept automatically. Optional length for YouTube items lets scheduled videos and streams end on time. Requires publishing the updated Firestore rules (`cinemaSchedule`).
- Halloween season decor, on automatically from 17 October to 7 November (local time) in both light and dark themes: the navigation gets a faint orange-violet tint, a glowing lower edge and a carved jack-o'-lantern clapperboard logo (also in the popup); seven glowing pumpkin lanterns hang from the navigation and tuck away on scroll; three bats cross the page on load (at most every 3 minutes). On wide screens (1640px+) the empty side margins get their own illustrated art on every page: a shaded branch with dry leaves and a sleeping bat wrapped in its wings and a foggy graveyard on the left (shaded headstones with «RIP», a crow on a cross, an iron fence, a lit candle and a glowing ghost), a black-widow spider with a glowing hourglass on a fading thread and a pumpkin patch on the right (ribbed jack-o'-lanterns with candle-lit faces, a plain pumpkin, fallen leaves and a warm glow on the ground); both corners fade softly toward the content. Every 20–35 seconds one small scene plays in turn: the spider climbs its thread and glides back down, the ghost vanishes and peeks out by the graves, and the jack-o'-lanterns gutter out and flare up (paused in hidden tabs and under reduced motion). Home shows a dismissible night-scene «Сезон Хэллоуина» banner (moon, graves and a haunted house with lit windows) with a countdown to 31 October and an orange «Подборка ужасов» button that opens horror films in Catalog. Shared buttons, menus and focus stay neutral; decor ignores clicks and stops animating under reduced motion. Settings → «Дополнительно» → «Сезонное оформление» turns it off.

### Fixes

- Catalog header («Все фильмы», result count) is readable in the light theme again: it used a fixed dark gradient under dark light-theme text; it now uses the light surface tokens there, while the dark theme is unchanged.
- Fixed sources opening a different film: a shared check now rejects any search result whose year is more than one year away from the film's (remakes and namesakes such as «Король Лев» 2019 for 1994; series are exempt for later seasons) or whose title is not the film's Russian or original title — extra meaningful words («Мама, я дома» for «Мама») no longer pass, while provider noise like «смотреть онлайн HD» is ignored. Ex-FS and Kinogo no longer let an identical title excuse a wrong year for films. Rejections are logged to the console for diagnosis.
- Reaction notifications now reach users whose page restores sign-in from the cached session: the inbox is read only after Firebase Auth is signed in as that user, and a failed read no longer silences the check for the next 10 minutes.
- Updater no longer reloads the extension in an endless loop when the host replaced a different folder than the one Chrome loaded: after one reload with the old version still running, the update stops with `RELOAD_VERSION_MISMATCH`. `MovieListSetup.exe` can now switch the extension folder while such an update is stuck in «awaiting confirmation» (it closes that operation instead of refusing with «Нельзя сменить папку во время активного обновления»).
- «Эфир» host relay now shares only the player (Element Capture, with Region Capture as a fallback on older Chrome) instead of the whole page.
- Relay and YouTube viewers get a small on-video bar with mute, a volume slider (relay) and fullscreen; the page-level «На весь экран» and sound buttons were removed because movie players already have their own.

</details>

<details>
<summary><strong>1.3.9</strong> — «Эфир» live channel, the new watch interface by default and a visual polish pass</summary>

### Features

- New «Эфир» page in the top navigation: one shared broadcast for everyone. Admins publish it from the new admin «Эфир» section — either a YouTube video or live stream link, or a catalogue movie by Kinopoisk ID — and viewers who join late start at the same moment as everyone else. Media is loaded by each viewer (YouTube embed or the regular movie player with a `startAt` seek), so the broadcast costs one Firestore document (`settings/cinemaChannel`) and no video bandwidth. The admin section shows what is on air now with a one-click stop, big source tiles, an instant YouTube preview with the video title and automatic live-stream detection, and a poster search for movies (a bare Kinopoisk ID still works when lookup is unavailable); the live player fades in instead of cutting from black, and a stalled connection falls back to a clear «Эфир недоступен» message. Movie broadcasts open as a player-only embed that plays like a TV channel: the channel clock is handed to player-cleaner inside the provider frame, which hides play/seek controls, blocks playback hotkeys, resumes on pause, snaps seeks and saved resume positions back to the broadcast moment and corrects drift over 3 seconds. Only the admin moves the timeline, straight from the normal player controls (pause, play, progress bar — for movies and YouTube videos alike); every viewer follows within a second or two. Episode arrows are hidden in broadcasts, while dubbing, quality and subtitles stay each viewer's own choice. Hardened for every viewer: positions are measured on Google server time, so computers with a wrong clock still agree; YouTube videos are locked too (no player controls, the page steers our wrapper's command bridge, the admin keeps YouTube's controls to drive them) with page-level sound and fullscreen buttons; muted-autoplay fallbacks surface a «включите звук» hint; the clock reaches players nested one frame deeper and resyncs when a background tab returns; Esc no longer closes the broadcast; and broadcasts are kept out of viewers' watch progress, so they add no per-viewer writes. Fallback relay for viewers whose country or network blocks every source: the admin can press «Транслировать мою вкладку» to share their tab with sound over direct WebRTC (no media server, sized for a few viewers); a viewer whose source errors or does not start within 45 seconds switches to it automatically, or by hand with «Смотреть трансляцию ведущего». Signaling uses `liveRelay/current` plus one small per-viewer doc that is deleted on leave and swept on start/stop; requires publishing the updated Firestore rules.
- The new «Смотреть» watch interface is now always on for every user; the admin-only «Плеер» toggle that gated it has been removed.
- Movie details: the poster now casts a soft colour halo behind itself, and titles without a backdrop get a blurred poster-tinted hero instead of a flat page.
- Watchlist, Watching, Favorites and Collection show card-shaped skeletons while loading; spinners and loaders stay hidden for the first 150ms so fast loads no longer flash.
- Empty states gained a soft icon medallion and a short rise-in; toggle actions (favourite, watchlist, watched, rate) answer with a small spring pop; movie-card posters zoom slightly on hover.
- `Utils.showToast` is now a neutral bottom-centred toast with a status bar and an optional action button; removing/adding a favourite on the movie page offers «Отменить».
- Provider ratings on the movie page count up from zero when they appear.

### Fixes

- The admin panel now follows the light theme: hard-coded white overlays, dark slate backgrounds and light text were moved onto theme tokens, and status colours get darker light-theme tones, so all admin text meets WCAG AA contrast in both themes.
- Fixed light/dark contrast defects found by a page-wide contrast sweep: Catalog type tabs no longer sit on a dark glass strip in the light theme, the «Try Again» error buttons on Collection, Watchlist, Watching, Ratings and Favorites use the neutral primary-button tokens (previously white text on a near-white or rose fill), and the Favorites counter and unavailable Home rating badges gained readable tones.

### Refactor

- Added a shared `--theme-ink-rgb` overlay channel and a `--z-dropdown` / `--z-modal` / `--z-top` stacking scale; ad-hoc 1000–100001 z-index values now use it with unchanged ordering.
- Replaced `transition: all` across page styles with explicit colour, opacity, transform, shadow and filter transitions, so layout properties no longer animate by accident.
- Extension pages now show in-page `ConfirmDialog` notices instead of native `alert()`/`confirm()` (new one-button `ConfirmDialog.alert()`, loaded on every page with navigation); third-party content-script overlays still use native alerts.
- Typography: hard-coded `'Outfit'` stacks now use `--font-family`, and 9–10.5px text was raised to an 11px minimum.
- Repeated inline styles in the admin panel moved into utility classes, and near-duplicate 760/720/680px breakpoints were folded into the shared 768px and 640px ones.
- Added `--elevation-1…3` surface levels (soft shadows in light, hairline ring + deep shadow in dark) used by cards, modals and dropdowns, extra `--space-2xs/smd/mlg` steps, and tabular numerals for ratings, counters and stats; off-grid 5/7/9/11/13/15px paddings, margins and gaps were snapped to the 4/8px grid.
- Remaining text-glyph icons in the admin sidebar and TMDB queue filter were replaced with matching stroke SVG icons.

</details>

<details>
<summary><strong>1.3.8</strong> — faster discovery, account rating sync and refined playback</summary>

### Features

- Title search now runs through Kinopoisk's own GraphQL search as a separate first step, before any hidden-page parsing, and asks for up to 30+ titles instead of 20. Searches that skip hidden pages (popup, movie quiz) also use it instead of spending kinopoisk.dev API quota; the hidden search page stays the fallback when GraphQL fails.
- Player control dock icons now form one set: play/pause, episode arrows, volume, subtitles, picture-in-picture, settings and fullscreen share a 24px grid, 2px rounded stroke and the dock's text color (play/pause stay solid). They replace a mix of Material, Ionicons and custom glyphs with different weights and hardcoded white fills. The dock also moves more smoothly: it eases down and fades out when it auto-hides and settles softly back in when shown, the centre play button scales in and out, and play/pause, fullscreen and picture-in-picture icons pop in when they switch; all of it is off with reduced motion. Dock icons are now exactly centered in their buttons: the padded content box was smaller than the glyph (the 26px Play/Pause everywhere, every icon at the 32px mobile size), which pushed icons 1–2px down and right. The volume icon also stays centered in every state: the low-volume speaker keeps a faint outer wave instead of sitting 2px left, and the muted one is nudged half a pixel.
- Extension pages now have their own favicon: the white mark on a dark rounded tile, with a dedicated 16px drawing (solid clapper arm, larger play). Tabs and bookmarks stay legible on both dark and light browser bars instead of falling back to the black toolbar icon.
- New logo: a cleaner clapperboard with a play symbol, designed in Figma. It replaces the navbar mark and the extension icons (16/48/128, black and white), so the toolbar, popup header, home and Random pages use it; the 16px icon is a simplified version that stays legible at that size. The poster placeholder image (`icon48.png`) is unchanged.
- Movie Details awards now name who from the movie won or was nominated ("Награду получил(а): Марлон Брандо", "Номинант: Аль Пачино") and, for lost nominations, who won the category ("Победитель: Джоэл Грей — Кабаре"). Data loads from the Kinopoisk ceremony page when the Awards tab opens, one request per ceremony; awards cached earlier are re-read once to get category links. A category the movie itself won is never shown as lost to it.
- Add an optional Watch entry with a keyboard-accessible source picker and separate torrent action. The browser-local admin switch defaults off; anime defaults to AnimeGo after room, explicit and saved choices.
- Add bounded local player statistics and a diagnostics dialog with JSON copy/reset. Reports contain aggregate counters and first-frame timing classifications, without URLs, titles or account data.
- Localize shared player controls in Russian and English, add shortcut help and accessible seeking/menu navigation, and retain per-title voiceover and quality preferences.
- Add Settings → Integrations with IMDb and Kinopoisk toggles: when one is on, ratings set or removed in the extension are mirrored to that account through the browser's own session on the site (the sign-in page opens if needed; no passwords or cookie values are stored). Failed sends are retried in the background, and a sign-out turns the toggle off. Kinopoisk requests from the extension carry kinopoisk.ru Origin/Referer headers (session DNR rule scoped to the extension), because Kinopoisk ignores the session otherwise; its GraphQL accepts only the site's own query texts, so all Kinopoisk queries are copied verbatim. Requires the new `cookies` permission and `api.graphql.imdb.com` host access.
- Filter the profile's ratings list by clicking a score in the rating distribution: the list keeps newest-first order, the active score is highlighted, and a second click or the "Show all" badge clears the filter. Distribution counts now use one (latest) rating per movie, so each count matches its filtered list; the total ratings figure is unchanged.

### Fixes

- Calendar loads much faster: the last result paints instantly from a local snapshot, fresh data fills in progressively, TMDB IDs (30 days) and episode/release data (6 hours) are cached, requests run six at a time instead of all at once, movies released over a year ago are skipped, and ended shows no longer fetch season lists.
- Calendar visuals: titles and labels follow the theme (they were hard-coded white and unreadable in light theme), collapsed months no longer show a stray border strip, today's date pill no longer shifts the date column, countdowns read "Завтра" / "через 21 день" with correct plurals, dates are parsed as local days, and show names are real links (middle-click opens a new tab).
- Fix "IMDb —" on card pages for films whose IMDb rating exists: Ratings, bookmarks, watching, watchlist, search and collections no longer rely only on ratings some other page happened to cache. A shared `ProviderRatingsBackfill` applies ratings already in the shared card cache at once and fetches the missing ones through the Movie Details path (Kinopoisk GraphQL, hidden page fallback, three at a time), stores them back and updates every card of the title; a recent real "no IMDb rating" answer is respected.

- Load Kinopoisk/IMDb ratings much faster on Home, catalog and Movie Details: title search and ratings with vote counts now come from Kinopoisk's own GraphQL API (`SuggestSearch`, `TouchMovieRating`, one JSON request each) instead of loading hidden Kinopoisk pages. Hidden pages remain the fallback, including new titles whose IMDb rating Kinopoisk's API does not have yet, and the hidden scraper now runs two frames in parallel.

- Fix Home/catalog cards showing "IMDb —" for titles whose IMDb rating is known: cards cached under a TMDB key now merge the ratings and vote counts Movie Details stored for the Kinopoisk ID, and a failed hidden-page scrape is retried after 15 minutes instead of being cached as "no IMDb rating" for 12 hours. "No IMDb rating" records cached before this fix (no `imdbCheckVersion`) are checked once more.

- Retry missing Kinopoisk/IMDb vote counts on Movie Details: when the first hidden-page scrape returns a rating without votes (common on a cold start), one delayed retry with its own request key and a longer timeout fills the vote line.

- Fix Movie Details parts that sometimes stayed empty on the first load until a reload: when the complete movie arrives after a partial cached or base paint, the page rerenders if it adds a backdrop, series type, seasons or provider ratings; seasons and an empty ratings refresh are started for the late data; and the poster-colored backdrop retries a failed image load once before hiding.

- Keep player keyboard shortcuts working after clicking player controls: a mouse click no longer leaves focus on the button (so Space pauses instead of re-clicking it), arrows/J/L/F/M work while a control is focused, and shortcuts pressed on the player stage outside a provider frame are forwarded to that frame. Shortcuts are captured before provider pages see them, so a provider player's own Space handler no longer cancels the pause. Tab-focused controls keep Space/Enter activation.

- Style Rated filter and sort selects from the first paint, so delayed localization or control initialization does not expose white system controls in the filter panel.

- Mark test fixtures as byte-exact in `.gitattributes`, so Windows checkouts with `core.autocrlf` no longer rewrite the HLS playlist line endings and break the fixture size check in `npm test`.

- Unify Watch, source-toggle and torrent toolbar button height, typography, spacing and focus styling in both themes and at narrow widths.
- Move diagnostics into the custom player's settings menu, including supported provider frames, with an accessible overflow icon beside minimize when custom controls are unavailable. Keep the source strip focused on Watch and Torrent, and scroll settings options within compact players so the additional action does not clip playback settings.
- Mount KinoGo and Ex-FS embeds while availability checks run in the background; retain missing-embed fallback and reuse completed checks. Give an explicitly selected provider priority over unrelated discovery, and expire remembered KinoGo mirrors after 24 hours. These remove identified startup waits; live provider speed has not been measured (see the [stage analysis](docs/player-startup-analysis.md)).
- Present readable player diagnostics before optional technical JSON, explain unavailable first-frame measurements, and keep diagnostics keyboard navigation from closing or focusing the player underneath.
- Reject the retired provider-controlled source-switch message in Movie Details and Search, and render player settings labels and submenu titles as text to prevent provider strings from becoming HTML.
- Escape Search embeds through the shared frame renderer and add an opt-in provider sandbox policy; no provider is enabled before its compatibility check.
- Route extension-owned HLS through a checked Fetch loader with separate remote/local profiles, blocked redirects, and terminal policy failures. Preserve direct MP4 and provider iframe playback with limited network guarantees; unsupported controlled HLS shows a source error or uses the parser fallback.
- Keep automatic source fallback finite and suppress it for manual selection and watch rooms. Reject stale preference writes and refresh completions; allow one expired-link refresh per logical attempt with a repeated-denial cooldown.
- Restrict response-header rules to their intended hosts, resource types and extension initiator; bound Kodik decoding and keep unsafe diagnostic payloads out of the new reporting path.
- Preserve the selected episode when a replacement voiceover lacks it, and keep room-viewer source controls locked.

### Refactor

- Add a reusable Chromium extension-player smoke harness with synthetic VP9/Opus HLS media, loopback-only fixtures, blocked external probes, and resource cleanup checks.
- Extract settings rendering, volume/rate state, subtitle appearance, timeline calculations and hover-preview ownership from the player cleaner while preserving existing playback behavior.

### Docs

- Audit and revise the source/player roadmap and execution plan, clarifying network-security boundaries, recovery budgets, environment requirements, and verification gates before implementation.
- Add an offline source-health runner (`npm run test:player-health`), a separate bounded live-probe entry point, player regression coverage (`npm run test:pro-player`) and isolated Watch/locale browser checks. Live monitoring is not configured; the implementation checkpoint records outstanding provider and installed-environment gates.

</details>

<details>
<summary><strong>1.3.7</strong> — unified filters, smoother navigation and faster playback</summary>

### Features

- Use consistent sorting across Rated, Favorites, Watching, Watchlist, Collections, bookmarks, catalog and torrent sources, with fully readable options and keyboard navigation.
- Adjust filters through rounded panels, compact choices and custom numeric arrows. Search keeps genre and country groups compact while showing selected and excluded choices; long mobile lists expand on demand.
- Resume a series directly from the next-episode card in Movie Details, using the same saved episode and position as Seasons.
- Move through the interface with calmer dialogs, cards, tabs and button feedback. Reduced-motion preferences are respected, and decorative animations stop after a short sequence.

### Fixes

- Initialize Search filters before query-driven results, preserve icons during localization and keep the newest catalog sort request authoritative during overlapping loads.
- Load Movie Details personal controls independently of optional metadata, and retain ready controls while the rest of the page catches up.
- Preserve Kinopoisk sequels, prequels and similar titles; restore late-arriving franchise sections and repair incorrect local Spider-Man trilogy identities without changing shared mappings.
- Keep movie-card action menus visible inside scrolling carousels and prevent artwork from blinking when Rated cards refresh.
- Reject stale lightbox/report previews and serialize release-note acknowledgement so open pages agree whether news has already been read.
- Switch playback providers without waiting for progress storage, preserve the newest player during competing starts and avoid repeated video scans caused by timeline updates. Auto-next uses one bounded, cancellable readiness path.

### Refactor

- Reuse shared sort, filter and numeric controls while preserving page-owned values, persistence and query behavior.
- Consolidate motion tokens and image observation, with regression coverage for themes, keyboard access, control geometry and component lifecycles.

</details>

<details>
<summary><strong>1.3.6</strong> — episode ratings, watch rooms and What's New</summary>

### Features

- Show localized release notes after an update as a version accordion: the latest release opens first, older releases stay collapsed, and the Updates section in Settings offers the same history with an unread badge plus preview support for future drafts. Playback checks have bounded waits, and manual opening remains available during an automatic check. Version 1.3.6 includes six highlights in Russian and English. Dates use compact localized labels. Acknowledgement is shared across open pages; release packaging validates the catalog against the manifest version.

- Browse seasons through keyboard-accessible tabs, a community episode rating chart and one selected episode card with playback, watched state and independent personal rating stars.
- Users can rate released episodes independently of the title rating; setting an episode score also marks it watched, and changing or removing that score preserves the watched mark. Private scores feed public community episode averages through `aggregateSeriesEpisodeRatings`; the season chart, summary and episode card show these user averages. The `aggregateSeriesEpisodeRatings` function (europe-west1) and the updated Firestore rules were deployed to `movielistdb-13208` on 2026-10-10.
- Restore passwords from the popup through a labeled email dialog with duplicate-send protection and localized feedback.
- Watch rooms can be left and ended. A member's new "Выйти" button leaves the room; for the owner it becomes "Завершить" and, after a confirmation, ends the room for everyone: the new `end` action of `watchRoomsStaging` marks the room ended and immediately expired (invites stop working, the scheduled cleanup removes it) and deletes the live RTDB room together with every member's access, so all players leave it at once. The deployed `watchRoomsStaging` function includes the `end` action.
- Returning to a watch room after a reload. The tab remembers its room (session storage, until the room ends or the tab closes) and rejoins it as soon as the player is ready, without using an invite place; the owner gets the invite code back. Ending, leaving, expiry, or a refused rejoin forget the room.
- Invite codes name the film (`<Kinopoisk ID>:<code>`). Pasting a code on another film's page no longer uses up a place in the room: the extension offers to open the right film, starts its player and joins automatically. A code is also recognised inside a pasted message, and older codes without a film still work.
- Watch rooms can be extended. Ten minutes before a room closes, every member sees how much time is left and the owner gets a "Продлить" button that adds 2 hours, up to 12 hours after the room was created; other members' rooms are extended automatically and a reload still rejoins the extended room. The deployed `watchRoomsStaging` function includes the `extend` action.
- Watch rooms wait for a member who is loading. When the extension player of an online member stalls for more than 1.5 s while the room is playing, the member who last controlled the timeline pauses the room ("Ждём, пока загрузится у …") and resumes it at the same moment once that member can play again, or after 20 seconds at most. Each member can trigger such a wait at most once a minute, offline members are ignored, and any manual play, pause or seek ends the wait. Provider players that report no loading events (Rutube) keep relying on drift correction.
- Watch rooms explain what happens. When another member pauses, resumes, seeks (by 10 s or more) or switches the episode, the others see a short note such as "Ика перемотал(а) на 42:10"; drift corrections stay silent. A viewer whose own pause or seek is undone by the room is told who controls it. If the browser blocks automatic playback, a "Включить просмотр" button appears and one click starts the player at the room's moment instead of leaving the member silently paused; a room position past the end of a shorter video is reported too.
- Watch rooms share the series episode. When the owner or a controller opens another episode (episode list, player navigation, the provider's own picker or auto-next), the room stores the canonical season and episode, and every other member's player opens the same episode before the shared timeline is applied; the new episode starts from the beginning until the publisher's player reports its position. A new room starts with the episode the owner is watching, so members who join open it automatically. A viewer who picks another episode is returned to the room's episode, while a viewer's own auto-next waits for the room's next episode. If a provider does not open the episode within 15 seconds, the member is asked to open it by hand instead of retrying. The deployed RTDB rules match `rules/database.rules.json`, including the `roomLive/{roomId}/state/selection` field writable by the owner and controller.

- Watch-room errors are shown in Russian ("В комнате нет свободных мест", "Срок действия приглашения истёк", …) instead of the server's English messages, with a generic Russian text for unknown or server-side failures.
- An action the room rejects (for example after access was revoked) no longer leaves that member's player out of sync: the player returns to the shared moment with the note "Действие не передалось комнате — возвращаю общий момент" instead of a raw "Ошибка синхронизации" message.

### Refactor

- Add `npm run test:watch-room`, which runs all thirteen watch-room test files; none of them were part of an npm script before.

### Fixes

- Keep episode rating actions correctly hidden and preserve readable resume buttons in both themes.
- Show person profiles immediately after the provider response, then enrich film posters and Kinopoisk IDs in the background without resetting the carousel or scroll. Reuse completed enrichment caches, lazy-load filmography posters, and cancel bounded background requests when leaving the page.
- Verify Home TMDB-to-Kinopoisk navigation against observed title, year and media type; personal cards use the bookmark's `movieId` ahead of legacy nested IDs, old preview caches are bypassed, and conflicting rating identities cannot change the card link or ratings.
- Home reserves both personal-section headings and card grids while authentication restores, then reuses the mounted sections. A versioned preview cache is isolated by user and invalidated by bookmark changes or account transitions; unchanged responses preserve card nodes, focus and ratings. Personal and community cards now enter rating enrichment after mounting, and known provider ratings survive failed or empty enrichment responses.
- Movie Details restores authentication for up to 15 seconds and distinguishes a connection timeout from a signed-out session. Local cached cards stay visible while stale metadata refreshes, without a Firestore read before first paint; usable Kinopoisk metadata appears before optional TMDB enrichment. Failed aggregation does not repeat the Kinopoisk request, loading has a bounded deadline, and cache writes no longer delay rendering.
- Popup cards, search results and account actions work with the keyboard. Rating editors follow both themes, trap and restore focus, preserve failed drafts, and report successful writes correctly; menus and average-score tooltips stay within the viewport.
- Popup feed and search requests ignore obsolete responses after filter changes, refresh, language changes or sign-out. Cards render before optional averages, background refresh preserves appended pages, and failed reads offer retry while retaining the last successful cache.
- Normalize popup spacing, title wrapping, image fallbacks and focus visibility in both themes. The side panel uses its available width and height; closed surfaces leave the tab order, and Back to Top follows the feed scroll.
- Keep the action popup at its intrinsic 400×520 size from the initial document layout, so Chrome's automatic sizing cannot leave it as a tiny clipped window. Viewport sizing applies only to the side panel.
- Block popup session restoration when approval cannot be verified, with a retry action. Cache only compact display-profile fields, bound popup profile entries to 20, and remove popup and legacy profile caches on sign-out.
- Watch rooms keep participants on the same moment more accurately. Room timestamps now use estimated Firebase server time (`.info/serverTimeOffset`) instead of each computer's own clock, so a participant whose clock is off no longer plays seconds ahead or behind, and a publisher whose clock runs fast is no longer rejected by the RTDB rules. A follower is seeked only when it is more than 1 s away from the room while playing (0.3 s while paused), so a pause or play from the room no longer makes everyone rebuffer. During playback the room now uses the player's periodic time samples (extension player, provider frames and Rutube): a follower that drifts by more than 1 s for two samples in a row is seeked back, and the participant who published the current state re-anchors the room when its own playback slipped, for example after buffering. Corrections have a 4-second cooldown so a slow source cannot fall into a seek loop. Player events caused by a room command are now matched to that command (target position or play/pause) instead of only a 1.2-second window, so a slow seek that reports late is no longer echoed back as a new room state and two controllers no longer bounce the timeline between each other. A source change no longer resets the room timeline to the last published position. Speed, volume, quality, audio and subtitles stay local; drift is corrected by seeking, not by changing playback speed.
- Random filters, reload and watch actions work with the keyboard; filter buttons announce their include/exclude state, dialogs manage focus, and pool search results have normal links. Language changes preserve selected filters, and damaged saved ranges are normalized before use.
- Random requests and searches ignore stale responses, delayed poster errors cannot replace the selected poster, and page exit clears pending timers. Empty results and loading failures have separate messages and actions. Search results use safe DOM rendering, and external poster URLs are validated for supported provider hosts.
- Personal pool mutations coordinate across extension tabs with Web Locks, and Random reflects storage changes without overwriting another tab's additions. Clearing asks for confirmation; failed writes report an error and keep the winner available for retry. The winner title remains a normal details link, with a hint that the Watch button removes the film from the pool.

</details>

<details>
<summary><strong>1.3.5</strong> — discovery, anime playback and profile improvements</summary>

### Features

- Open a film on Kinopoisk or IMDb from the Movie Details rating tiles: clicking the Kinopoisk or IMDb score opens that title's page in a new tab. The IMDb tile becomes a link only when the film has a valid `tt…` ID, and both tiles have a hover state, a keyboard focus ring and a descriptive label.
- Replace every browser `confirm()` in the extension with a shared in-page confirmation dialog (`src/shared/components/ConfirmDialog.js`, styles in `components.css`): deleting a review or rating (Movie Details, Search, popup), removing a bookmark or deleting a collection (Bookmarks), removing a title from Watching or the Watchlist, resetting settings, and the admin page's destructive and bulk actions. `await ConfirmDialog.confirm({ title, message, confirmLabel, danger })` resolves `true` only on the confirm button. The dialog follows the theme, sits above other dialogs including the player, starts focus on "Отмена", traps Tab, and treats Escape or a backdrop click as cancel without closing the dialog underneath. Labels come from the new `confirm_dialog` locale section. Search and the popup previously asked "reset all settings?" before deleting a rating; they now name the actual action.
- Add AnimeGo (animego.me) as a player source for anime, including titles Kinopoisk types as a series or film with the "аниме" genre (Japanese language or country also counts). It finds the title by exact Russian or original name and year, trying each part of combined names such as "Solo Leveling: Поднятие уровня в одиночку", and loads the requested series episode on demand. The chosen dub's Kodik embed is resolved to its direct HLS streams (new `KodikStreamResolver`, requests without a Referer) and plays in the extension's own player; its settings menu lists the dubs ("Озвучка") and the stream qualities ("Качество") and switches either in place from the same position. Kodik and Sibnet iframes remain the fallback when a stream cannot be resolved or fails, and only then does the "Озвучка" selector appear in the source toolbar — including when the stream fails mid-episode, which the parser announces with a `providerdubstatechange` event so the toolbar and progress tracking update without a source switch. The chosen dub and quality carry over to later episodes. Seasonvar's voiceover list uses the same shared player-menu bridge. A new `AnimeGoAdapter` (direct episode selection) enables the player's "Предыдущая / Серии / Следующая" controls for AnimeGo; choosing an episode there, or with the prev/next arrows inside the extension player, swaps that episode's stream into the same player with the chosen dub and quality, and remounts only when the iframe fallback is active or the episode has no stream. Seasons map to AnimeGo explicitly: a later season plays AnimeGo's own title for it ("… 2: …", "Season 2", "2 сезон"), otherwise the base title's episodes are numbered across the catalog's seasons; a catalog season longer than its AnimeGo title (Kinopoisk lists Solo Leveling as one 25-episode season) continues into AnimeGo's following season titles, so S1E19 plays episode 7 of "… 2: Восстаньте из тени"; and a season that cannot be mapped shows "Сезон N недоступен на AnimeGo" instead of a wrong episode. The episode picker uses AnimeGo's episode list when the catalog has none, marks filler episodes ("F" badge, dashed border) in every mapped season, shows watched episodes with a check mark, labels "Серия N из M", splits seasons longer than 100 episodes into ranges that open on the playing episode, and adds a search by episode number for longer seasons (typing reveals the episode, Enter plays it, a missing number shows "Такой серии нет"). Playback in the extension player is now tracked like Seasonvar: `PlaybackController.attachExternalVideo()` binds progress, completion and end-of-episode events to a parser-mounted video, so AnimeGo saves "continue watching" positions, resumes them, marks finished episodes watched automatically and offers auto-next; tracking re-attaches after an in-place episode switch and stops on a source switch, while the iframe fallback reports nothing. Kodik frames receive the AnimeGo Referer through a narrow DNR rule. The source is registered last in priority, so other content and the Search page's primary parser are unchanged.
- Add "Refresh Data" ("Обновить данные") action to the movie details title menu (`⋮`), enabling users to immediately purge cached movie details, reverse identity mappings, and collection records to force a clean re-aggregation from upstream providers.
- Replace the personal pool and shared marathon's horizontal roulette with a poster wheel, top pointer, and central spin control. A gear menu saves a shared spin duration from 2 seconds to 30 minutes, entered in seconds, with a fast start and gradual stop; pool weighting and the server-selected marathon result stay intact.
- Add bundled wheel music from the supplied Pole Chudes recording: 2:27–3:37 loops during personal-pool and marathon spins and fades to silence over the final 1.2 seconds (at most half a short spin) before stopping at the configured deadline; 3:38–3:41 plays once when the winner appears. A compact speaker button beside the wheel settings opens the saved 0–100% volume slider without reserving a row below the wheel. It stays available during spins and controls both tracks independently of the fade; 0% mutes them and updates the speaker icon. Closing the wheel, opening the selected film, leaving the page, and rerolling stop the previous sound.
- Share timeline frame previews across direct-video/HLS sources, native Rutube and torrent playback, and supported provider frames. Track the active Venom movie/episode and provider HLS media behind blob URLs, recognize extensionless manifests, and preserve the active stream's loader configuration. Keep the frame and timestamp inside the player so provider overlays cannot cover them; unavailable preview sources retain the timestamp without seeking the main video.
- Notify users about reactions to their ratings when they open the extension: a card under the header lists who reacted, with which reactions, and on which film (up to three, plus "Ещё N"); opening an entry goes to the film, and opening or closing the card marks the reactions read. Built to keep Firestore usage minimal: the existing `aggregateCommentReactions` trigger writes newly added reactions on another user's rating into one capped inbox document per user (`userNotifications/{uid}`, newest 20; repeat reactions by the same person replace their entry; removals and self-reactions cost nothing). The client reads that single document at most once every 10 minutes across all extension pages and writes only when marking it read. Firestore rules let only the owner read the inbox and change nothing but its read stamp. The `aggregateCommentReactions` function and the Firestore rules were deployed to `movielistdb-13208` on 2026-10-05; the client part ships with the next extension release.
- Mini-games: Word Guess gains a "Подсказка" button that reveals an unguessed word at about half the current best rank (never the answer; it counts as an attempt and is marked in the history) and a two-step "Сдаться" button that reveals the word of the day and keeps that result until the next puzzle; the sidebar now shows the hint count instead of repeating attempts and best rank.
- Mini-games: the Rubik's Cube gains "Отменить ход" (also Z), "Сбросить" back to the current scramble, "Перемешать", and Easy/Medium/Hard difficulty (4/10/20-move scrambles, Easy by default, separate best times; Hard keeps the existing record). A selected face now shows counter-clockwise/clockwise buttons instead of the axis switch that did nothing, "2" followed by a face letter makes a double turn, the timer starts on the first move, and sticker labels use localized colour names.
- Mini-games: Tetris deals pieces from a 7-bag, rotates with SRS wall kicks in both directions (↑/X clockwise, Z/Ctrl counter-clockwise), adds a hold slot (C/Shift) shown next to the next piece, and gives a grounded piece a 500 ms lock delay that moves and rotations restart up to 15 times.
- Mini-games: 2048 announces the 2048 tile with a "Продолжить" choice, Snake queues quick turns instead of dropping them, and Snake/2048 use a larger 320 px board. Tetris, Snake and 2048 respond to swipes and drags (a tap rotates in Tetris), Tetris and Snake pause automatically when the window loses focus, game keys work on any keyboard layout, and the quiz picks from about 70 well-known titles instead of 18.
- Mini-games: all game text comes from the new `games` locale section, so the games follow the English or Russian interface language (no more mixed "GAME OVER").
- Ratings page live updates. A film rated in another tab or page now appears on an open Ratings page once the rating aggregate is updated, without a reload. At the top of the default "newest first" list it slides in first with a "Новое" label and a neutral outline for a few seconds. When you are scrolled down, a different sort is active, or the tab is hidden, the grid stays put and a "Новые оценки: N · Показать" pill appears below the navigation. Clicking the pill, or scrolling back to the top, inserts the films and moves to them. Returning to the tab, or going back to the page from history, re-reads the first page (at most every 30 seconds) and handles new or changed films the same way. Films rated since your last visit are marked "Новое" when the page opens. Ratings you save on this page are not marked again when the server echoes them.

### Fixes

- Profile page security: titles, genres and posters in "Недавние оценки" come from shared movie documents that any approved user can edit, and were inserted into the page unescaped. They are now escaped, and poster URLs other than http(s), extension and inline-image ones are dropped, so movie metadata can no longer add links, markup or styles to profiles.
- Profile page works from the keyboard. Edit, close, cancel, retry, photo and banner removal, the password toggle, "Все оценки" and the cropper buttons now react to `click` instead of `mousedown`, so Enter and Space activate them. The avatar and banner file inputs stay focusable (visually hidden instead of `display: none`) and show a focus ring on their preview. The edit and crop dialogs move focus inside when opened, keep Tab within the dialog, close with Escape (the cropper first) and return focus to the control that opened them. Recent-rating cards are plain links again, so Ctrl/middle-click opens them in a new tab.
- The profile page no longer gets stuck on "Please sign in" when Firebase restores the session slowly. It subscribes to sign-in changes before waiting, waits up to 5 seconds instead of 1 when a stored session exists, and loads the profile when the sign-in arrives later or in another tab; signing out hides the profile and shows a localized sign-in message. Profile content is hidden while loading or on an error instead of showing "Loading..." and zero counters next to the error panel, and a late response for a previous user no longer overwrites the current one.
- Another user's profile no longer looks like your own: the "Продолжить просмотр" block with your empty state and your list link is hidden, the taste section reads "Вкус" with wording about that user, the counters are no longer links to your own Ratings and Bookmarks lists, "Все оценки" is hidden, and the tab title shows "Профиль: {имя}". Visitors who are not signed in see the sign-in message for `?userId=` links instead of "Profile not found". Stat counters are announced by their visible value instead of an English `aria-label`.
- Profile page errors are no longer shown as empty data. The profile, counters and recent ratings are read with a new `throwOnError` option (`UserService.getUserProfileWithStats`/`isUsernameAvailable`, `ProfileService.getUserStatistics`/`getRecentRatings`, `FavoriteService.getFavoritesCount`; other callers keep the old tolerant behaviour). A lost connection used to show "Profile not found" and zero counters that were then cached for 24 hours; now the saved profile is shown with a "Нет связи" notice, or a localized load error when nothing is saved. A failed ratings read shows "Не удалось загрузить оценки" with a retry button instead of "Оценок пока нет", and a failed next page is retried on the next scroll. Ratings stored as strings no longer break the average.
- Saving the profile is safe against partial failures. The username check and the current password are verified before anything is uploaded or written, and a failed username check is no longer reported as "already taken". Avatar and banner uploads from the profile page get their own object name (`uploadAvatar`/`uploadBanner` `versioned` option), the old file is deleted only after the profile document points to the new one, and uploads are removed again if the document update fails. A repeated Enter or click while saving is ignored. If only the password change fails, the profile stays saved and the dialog stays open for the password. Firebase errors appear as localized messages instead of raw SDK text.
- Fewer Firestore reads and Kinopoisk API calls on the profile page. `ProfileService` reads a user's ratings once and shares that read (60-second memo, in-flight requests deduplicated, cleared on an explicit reload) between the statistics and every "Недавние оценки" page. Before, the statistics and each page of 10 cards read all of the user's ratings again, so scrolling through 300 ratings cost thousands of document reads. Movies missing from every cache use a title stored on the rating document when there is one; the rest are fetched from the Kinopoisk API three at a time instead of one after another.
- Profile images are smaller and cached reliably. A cropped avatar is scaled to at most 512×512 and a banner to 1500×500, instead of keeping the photo's full resolution for an image shown at thumbnail size across the extension. `ImageCacheService` no longer caches error responses or non-image bodies (a 403/404 page used to be kept as the "image" for 7 days), skips entries over 2 MB so one large GIF cannot evict every other cached image, drops non-image entries left by earlier versions, and serializes writes so caching the avatar and banner together no longer loses one of them. A broken avatar URL shows the initials instead of a broken-image icon, and "Продолжить просмотр" posters get the same placeholder as recent ratings.
- Profile privacy and validation in the Firestore and Storage rules (in the repository, not deployed in this task). Other users' profiles, which contain their e-mail, are readable only by approved users and admins; everyone still reads their own profile, including while pending approval. Owner updates are validated for the fields shown to others: a safe `bannerURL` (also on create), a 3–20 character `[A-Za-z0-9_]` username with a matching `usernameLower`, at most 50 characters per name, 200 for the bio and `displayName` limits, and a known `displayNameFormat`. Only changed fields are checked, so legacy documents keep working. Storage accepts only owner uploads of PNG/JPEG/WebP/GIF up to 5 MB for avatars and banners (any type and size were accepted before).
- The profile page no longer keeps other users' private data on disk. Cached profiles store only the fields the page shows (no e-mail, admin or approval flags), the join date as an ISO string (a cached Firestore timestamp showed "Invalid Date" and broke the offline fallback), and at most 20 profiles; signing out removes cached profiles and profile images.
- Saving the profile from the Navigation profile dialog with a new photo works again: it stored the upload result object as `photoURL`, which the Firestore rules rejected.
- Profile page polish: every remaining text, placeholder, tooltip and screen-reader label is localized (validation and file errors, password section, display-name options, upload hints, empty and error states; the Russian "GIF cannot be cropped" message was wrong), the page `lang` follows the interface language, field errors are announced and linked to their inputs, and the password toggle reports its state. Typed passwords are cleared when the dialog closes, and password fields carry `autocomplete` hints. The crop area can be moved with the arrow keys (Shift for 1 px) and resized with + and −, a drag that starts at the screen edge no longer jumps, and the selection follows window resizes. Keyboard focus is clearly visible in form fields on the light theme, "Повторить" uses the neutral primary button instead of danger red, and Google Fonts no longer block the first paint. The never-shown "⋮" menu, unused social-link fields and unused legacy counters (`ProfileService.getFavoritesCount`/`getWatchlistCount`, `UserService.getUserStats`) were removed.
- Removing a Google account photo on the profile page is now saved; before, only photos uploaded to Storage could be removed and the Google photo came back after saving.
- "Продолжить просмотр" shows real progress only: no bar for titles that have not been started or have no known duration (it used to show 8%), 100% and "Просмотрено" for completed ones, an accessible `progressbar`, and season/episode labels in the interface language.
- AnimeGo finds titles that Kinopoisk and AnimeGo inflect differently: "Невероятные приключения ДжоДжо" (Kinopoisk) now matches AnimeGo's "Невероятное приключение ДжоДжо" because titles are also compared by word stems (scored just below an exact match; a year difference of more than one still rejects), and release qualifiers such as "(TV)" are ignored. Later seasons that AnimeGo lists under a subtitle instead of a number are found by the season's premiere year: JoJo season 6 (2026) maps to "… Гонка «Стальной шар»", seasons 2-5 to their parts, with series kinds preferred over specials and part 1 over "Часть 2" of the same year. Checked against live AnimeGo search results.
- Movie Details shows the IMDb rating again when the IMDb ratings proxy is unavailable: a missing IMDb rating (not only missing vote counts) now loads the hidden Kinopoisk page, which displays it. TV series opened from Home also get their IMDb ID, because TMDB TV details now include `external_ids` in the same request. The IMDb rating tile links to imdb.com again for such titles: the IMDb ID found on the Kinopoisk page reaches the tile and is stored in the shared card-rating cache, so later visits link without another hidden page load. A title checked within 12 hours that still has no IMDb rating or ID (no IMDb page) is not re-scraped on every visit; Movie Details now remembers the check even for titles the Home/Catalog cards never enriched. Details cached before this change keep their old data until they expire or are refreshed with "Обновить данные".
- Home cold start in English went from about 9.3 s to 1.6 s in a local measurement (70 TMDB requests down to 35 before the page and 19 in the background). English recommendations no longer wait for a full Russian refresh: Russian titles for Kinopoisk search come from the cached Russian lists, or are fetched in the background after the page renders and added to the English cache for the next visit. TMDB-only refreshes lock per language. Requests through the TMDB proxy are capped at 6 at a time per page, because a burst of 30+ parallel requests started new Cloud Function instances and some waited about 7.5 s on a cold start. Airing-anime season details are cached for 24 hours and shared by both languages, and Series requests trending page 3 together with the other lists instead of as an extra sequential step.
- Ratings and lookups: a failed Kinopoisk search (timeout, blocked page, network) is no longer stored as "not on Kinopoisk": it is not cached for the session, writes no negative mapping, and the card retries after 2 minutes instead of 15. While the IMDb ratings proxy is unavailable (including before it is deployed), cards skip the TMDB `external_ids` lookups it would need, and the back-off is shared by all extension pages for 10 minutes. Per-card diagnostics are off by default: `[KinopoiskSearchTrace]`, the per-search scraping log and the `[QuotaTracker]` table follow `localStorage['movielist:debug-ratings'] = '1'` on extension pages; `[KinopoiskOffscreenTrace]` (background) and `[KPScraperTrace]` (Kinopoisk page) follow `chrome.storage.local.movielistDebugTraces = true`. Warnings still log.
- Faster and more reliable KP/IMDb card ratings. IMDb ratings for all cards being enriched are now read in one request through a new secret-free `imdbRatings` Cloud Function (IMDb's GraphQL; 3 titles in about 0.6 s in a local run against IMDb), instead of a hidden Kinopoisk movie page per card. That page now loads only while a rating is still missing, so most new cards need one hidden page load instead of two. IMDb title pages (HTTP 202 bot challenge) and the IMDb title search (no CORS for extension pages) are no longer tried per card. Cards no longer wait for vote counts, which compact cards do not show; a title without an IMDb rating is rechecked after 12 hours instead of on every visit; the movie-page scraper returns as soon as both ratings are present. Movie and TV cards with the same TMDB ID no longer share ratings, Kinopoisk matching prefers a series for TV cards (and a film for movies) and no longer accepts a short title inside a much longer one ("Мятеж" vs "Мятеж на Баунти"), and the last-resort IMDb value from page scripts is read only from the structured rating object. Featured-card loading labels read "КП" and are localized. The `imdbRatings` function is not deployed yet: until it is, cards keep using the hidden Kinopoisk movie page for IMDb.
- Home page loads much less data. TMDB list posters were requested at `original` size (about 1 MB each, roughly 50 MB for the ~58 Home cards); lists now use `w342` posters (about 63 KB) and the hero slider uses `w500`. Grid posters load lazily and only the first slider page loads eagerly. Sections show skeleton cards while recommendations load instead of empty space. Connection hints now target the TMDB proxy, Firestore and TMDB images instead of unused hosts. The Home cache moves to `home_discovery_cache_v13` without unused description and backdrop fields; an existing v12 cache is shown once with resized posters while fresh data loads, then removed.
- Better Home recommendations. Sections skip titles without a poster, titles whose name has no Latin or Cyrillic letters (untranslated Chinese or Japanese names), and titles with too few TMDB votes (films 100, series 50, cartoons and anime 30), so Films no longer lead with direct-to-video titles with a few dozen votes and Cartoons no longer opens with an untranslated low-vote title. Films and Series fill up to 12 cards from further provider pages. Cartoon and anime queries no longer return titles that have not aired yet. "Выбор сообщества" ranks films by a vote-weighted average, so a single 10/10 rating no longer outranks widely rated films.
- Home Firestore reads: the Watching and Watchlist lists are read once and shared by the personal tier and the dashboard counters (they were read twice), and the dashboard's rating statistics, which scan all of the user's ratings, are cached for 5 minutes. Home services are created once per page instead of on every request, which also keeps the click-time Kinopoisk lookup deduplication intact.
- Home reliability and accessibility: a TMDB failure now shows an inline message with "Повторить" in the recommendation sections while the personal sections still load, instead of replacing the whole page with an error. When the cache was stale, refreshed recommendations are applied once they arrive if the user is still at the top of the page. Slider page dots are real buttons, arrow keys switch pages, and tabbing onto an off-screen card moves the slider to it. Animations respect reduced-motion settings, provider data in slider cards is escaped, the empty personal section links to the catalog, and all Home text comes from the new `home` locale section.
- Home second pass. After sign-out or an account switch, a slow response for the previous user can no longer redraw that user's bookmarks; signed-in users no longer see the "Войти / Зарегистрироваться" banner flash while Firebase restores the session (a skeleton is shown instead). A failed bookmarks read now shows "Не удалось загрузить ваши закладки" with "Повторить" instead of the empty "no bookmarks" state, and failed reads are retried rather than reused. TMDB requests time out after 12 seconds, so a stalled proxy reaches the inline error instead of leaving skeletons forever. Bookmark and community posters saved at Kinopoisk `orig` or TMDB `original` size are shown at card size (`300x450` / `w342`). "Продолжить просмотр" is ordered by the latest playback and shows where you stopped (season and episode, or the time for films). "Выбор сообщества" ranks the 24 highest-rated and the 24 most-rated films together with a fixed prior (7.0 over 5 votes) and is cached in the browser for 30 minutes, so a visit reads those ~49 documents at most twice an hour instead of every time; the dashboard's rating statistics refresh as soon as you rate, edit or delete a rating. TMDB films and series with the same numeric id are no longer treated as duplicates.
- Home "Аниме" now shows anime that is coming out now instead of popular titles from the last three years (which read as a list of 2023 hits) or the trending list (which surfaced year-round long-runners). New `TMDBService.getAiringAnime()` combines Japanese animated series that premiered in the last ~4 months with older series whose episodes air this week, excluding year-round broadcasts with seasons of more than 100 episodes (Detective Conan, Doraemon, One Piece, Pokémon); currently airing sequels come first, then new series. Cards are labelled "Новинка", "N сезон" or "Новые серии", so a series that premiered years ago but airs now does not look old. The popular-anime pool only fills empty slots. Cost: 4 discover requests plus up to 16 series-detail requests per 4-hour refresh. The Home cache moves to `home_discovery_cache_v14`; v13 is shown once while fresh data loads, then removed.
- Home in English: recommendations are requested from TMDB in the interface language (`en-US` for English, `ru-RU` otherwise) and cached per language (`home_discovery_cache_v13` for Russian, `home_discovery_cache_v13_en-US` for English), so the slider and the grids show the same English titles; changing the language reloads them, and a slower response for the previous language can no longer overwrite the new one. English cards keep the Russian TMDB title as a hidden search title, so the click-time Kinopoisk lookup and the KP/IMDb rating lookup still search by the Russian name first (for an English user with no Russian Home cache, the first load also fetches the Russian lists once). Movie cards in English mode use an original or English title only when it is written in Latin script, so Japanese, Chinese and Korean originals no longer replace readable titles.
- Layout: the "Сообщить об ошибке" tab is a 24px edge handle (the WCAG minimum target size) that widens to 40px on hover or keyboard focus (32px on touch screens), so it no longer covers the first slider card and section headings; Home's empty band above the slider shrank from about 90px to the catalogue's spacing. Home now has a visually hidden page `<h1>`, and slider, banner and dashboard titles no longer skip heading levels. On the slider, the browser's own scroll of the clipped track after a card receives focus is undone, so tabbing to an off-screen card shows it instead of shifting it twice.
- Cards and navigation everywhere: Ctrl/Cmd/Shift+click on a movie card opens it in a new tab like a normal link; search-style cards have one keyboard stop (the title) instead of two, their ratings label is localized, and the poster placeholder follows the light theme. When no interface language has been chosen yet, the extension now follows the browser language (Russian for Russian browsers) instead of always defaulting to English. Per-card `[MovieRatingsTrace]` and `[KPCardTrace]` logs are off unless `localStorage['movielist:debug-ratings'] = '1'` (Kinopoisk lookup errors still log), and the ratings observer releases cards removed by a re-render.
- Align movie card contents across a row. Cards with the "Редактировать оценку" menu item also rendered an always-empty `.mc-actions` block with `margin-top: auto`. It split the free space with the ratings row, so in one row the ratings divider, scores and rater badge sat at different heights and some cards had a gap under the badge. The empty block and its rule were removed, so the ratings row and rater badge sit at the bottom of every card (Ratings and Favorites pages).
- Fix rated films showing up on the Ratings page with no title, poster or description until someone opened their details page. After a film's first rating, `cacheMovie(movie, true)` ignored `isRated` and wrote the metadata to Firestore only if `hasCommunityRating` was already set. That flag only appears after the `aggregateMovieRatings` trigger runs, so the metadata went to the rater's local cache and the trigger created a movie document with ratings only. `isRated` now writes the metadata (never aggregate fields) right away. The Ratings page also repairs such documents itself: for cards without a title or poster it checks local caches, then the Kinopoisk API (up to 8 films, 2 at a time, once per film per visit). It stores the result in Firestore so the film is fixed for everyone, and replaces the placeholder card with a complete one.
- Rating a film no longer deletes the Ratings page cache. The next visit shows the cached first screen instantly and refreshes it in the background instead of showing a full loader. Clearing the popup cache no longer reads all of `chrome.storage.local`. Editing only the comment of your rating on the Ratings page keeps the card in place, as the server does, instead of moving it to the top until the next reload.
- Speed up the "Оценённые" (Ratings) page. Each page of films now loads its community ratings with one batched query (`RatingService.getMovieRatingsBatch`) instead of a separate query pair per film plus a duplicate averages query (about 21 Firestore reads per page down to about 4), and loads provider ratings, community ratings, bookmarks and rater profiles in parallel instead of one after another. The check for legacy rated movies without `lastRatingUpdatedAt` no longer reads the entire `movies` collection on every visit: the scan result is cached, and only the IDs it found are re-read (none when the scan found nothing). After 12 hours the cached result is still used while one background scan refreshes it, so the full scan never delays the first page; only the very first visit without any cached result waits for it. Rater names and avatars no longer turn back into grey placeholders after more films load, because profiles now accumulate across pages instead of being cleared per page. The page cache also stores those profiles, so the cached first screen shows names and avatars straight away.
- Fix sorting on the Ratings page. "Средняя оценка" sorts now return films: the key `avg-rating-desc` was split into field `avg` and direction `rating`, and Firestore was asked to order by a non-existent `avg` field. Changing the sort now reloads from the server when the server order changes. Only date and average rating are ordered by Firestore. "Моя оценка", title and year load all remaining pages and sort the full list on the client, so films without a title or year are no longer dropped by the query. "Моя оценка" now uses your own rating rather than whichever rater a card features. Reloading the page from a new sort or filter also resets the page cursor, so a page load in progress can no longer continue in the old order.
- Card actions on the Ratings page run once per click. Favorite, Watching, Watchlist, Watched and edit were wired to both `mousedown` and `click`, so one click could add and then remove a bookmark. They now use a single `click` handler that also works from the keyboard and ignores repeat clicks while a save is in progress. Card navigation now opens Movie Details: the shared card-navigation handler had been attached to an undefined element, so clicking a card went to the old Search route instead. Clicks on a rater's name open their profile without also opening the film.
- Small Ratings page fixes: "Редактировать оценку" appears in a card's menu only when you have rated the film, opens again (the movie ID from the button was a string and never matched), and edits your own rating instead of the featured rater's. A saved edit keeps the film metadata when the rating is written. The "Пользователь" filter is now visible (it was hidden by an inline style) and lists the raters of all loaded films, not just cached ones. The empty state's "Искать фильмы" button works (its inline handler was blocked by the extension CSP).
- Ratings page rater names and avatars no longer stay grey placeholders. When the page loaded from cache before Firebase restored the sign-in, the profile request failed silently but its users were still counted as loaded. Now only profiles actually received, or looked up while signed in, count as loaded, and missing ones are fetched and repainted once sign-in is restored. A user without a profile document shows their fallback name instead of a skeleton. The card diff now also tracks the loading state, so a profile with the same name and photo as the fallback still replaces the skeleton.
- Ratings page filters persist between visits again. The cached first render saved the default filters before the saved ones were read, so sort and filters were reset whenever a cache existed. A saved average-rating range is now shown on the slider instead of 1–10. A restored genre or year keeps its label after the lists are rebuilt and stays selectable before its films load. "Сбросить" now also resets the sort label and saves the defaults.
- Ratings page order stays stable while the average-rating range filter is active. Firestore orders that query by average rating, but the page kept sorting the loaded cards by the chosen sort, so new pages appeared between earlier cards. The page now sorts by average rating (high to low) while the filter is on, and the disabled sort dropdown shows that sort. The chosen sort returns when the filter is cleared. Cards with equal values are now ordered by movie ID compared as text, the same way Firestore orders document IDs.
- Ratings page messages follow the interface language. Menu labels after Favorite/Watching/Plan to Watch/Watched actions use the `movie_card` strings instead of English text. Toasts come from the new `ratings.toast` locale section, as does the tooltip on the locked sort dropdown (`ratings.sort.locked_by_avg_filter`). Rating save errors show a toast instead of a browser `alert()`.
- The rest of the Ratings page now follows the interface language as well: the results count, active filter tags, load and sign-in errors, the edit-rating dialog (title, "no comment", score badges, close button), the "current rating" heading, the "All" dropdown options, the filter toggle's label, and the page title and `lang`. Active filter tags are built with text nodes, so search text is no longer inserted as HTML. The edit dialog escapes the poster URL and title and no longer shows "undefined" for a missing year.
- Ratings page security: profile and comment text can no longer inject HTML into cards. The shared `Utils.escapeHtml` and `MovieCard.escapeHtml` used the `textContent`/`innerHTML` trick in the browser, which leaves quotes unescaped, so a title or comment containing `"` broke out of attributes such as `data-comment` and `alt`; both now escape `&`, `<`, `>`, `"` and `'` everywhere (all pages benefit). Rater avatars (`photoURL` from another user's profile) were inserted into `src` unescaped; `MovieCard.safeImageUrl()` now accepts only `http(s)`, `chrome-extension`, inline image data and extension-relative paths. Firestore rules (`isSafePhotoUrl`) reject other `photoURL` values when a user creates a profile or changes the photo; the rules change is in the repository but was not deployed in this task.
- Broken posters and avatars on cards now fall back to the app images. The fallback was an inline `onerror` attribute, which the extension CSP blocks, so it never ran; `MovieCard.bindImageFallbacks()` handles image errors with a listener instead, including avatars whose markup is replaced later.
- The Ratings page works from the keyboard. Filter dropdowns, "Сбросить", the filter toggle, "Повторить", the filter-tag remove buttons and the edit dialog's buttons reacted only to `mousedown`, so Enter and Space did nothing. They now use `click`; the dropdowns follow the listbox pattern (arrow keys, Home/End, Enter/Space, Escape, `aria-expanded`/`aria-selected`) with a visible focus ring, filter-tag removal is a real button, and the locked sort dropdown is disabled for the keyboard too. The edit dialog moves focus inside when it opens, keeps Tab inside, closes with Escape and returns focus afterwards. Both average-rating slider handles and the score slider have accessible names.
- Faster Ratings page. The Google Fonts stylesheet no longer blocks the first paint (`src/shared/utils/asyncStyles.js` switches it on once loaded, since the CSP blocks inline `onload`), and the Firebase Auth SDK is preloaded with the others. Pages hold 12 films instead of 8. "Моя оценка", title and year sorts read the remaining films 40 at a time and render the list once at the end, showing progress in the results line, instead of re-rendering every card and rebuilding all three filter lists after each page of 8. Filter option lists are rebuilt only when their values change and use one delegated listener. Rater profiles load in parallel chunks, and a failed chunk no longer discards the profiles that did load (`UserService.getUserProfilesByIdsDetailed`); failed IDs are retried later. Repairing films without metadata checks only this browser's caches (`MovieCacheService.getLocalCachedMovies`) instead of re-reading the incomplete Firestore documents, and routine console logging was removed.
- Ratings page reliability: a failed rating save now restores only that card instead of replacing the whole list with a copy taken before the save (which dropped pages and live updates loaded meanwhile and turned dates into strings). A second click on "Сохранить" while saving no longer writes twice, and the dialog no longer waits for a profile read the page already has. The 30-second load timeout keeps cards from the cache or an earlier load on screen and shows a toast instead of replacing them with the error screen. The first server page orders healthy films by `lastRatingUpdatedAt` when legacy films are merged into it (it compared metadata `updatedAt`). Favorite, Watching, Watched and Watchlist actions find the film the same way. Checking a collection in a card menu no longer forces white text, which was unreadable in the light theme.
- Movie cards follow the interface language: "Перейти в профиль", "+N ещё", "Скоро в кино", the unreleased/no-ratings tooltips and the rater dates now come from `movie_card` locale keys. The missing `movie_card.no_ratings` and `movie_card.options` keys were added, so the card no longer shows the raw key.
- Mini-games: Word Guess no longer stops working after the bundled calendar ends on 2026-11-18; later dates cycle through the 90 bundled puzzles, so a puzzle repeats every 90 days until new ones are generated.
- Mini-games: Tab no longer gets stuck in the games window on hidden controls and now reaches the Word Guess input; a move made with the Rubik's Cube buttons no longer collapses the "Управление ходами" panel or drops keyboard focus.
- Mini-games: pressing P after Game Over in Tetris, Snake or 2048 no longer replaces the Game Over screen with a pause screen. Escape or a click outside the window during a running round (Tetris, Snake, 2048, Rubik's Cube, Quiz) now pauses the game and asks before closing; the close button still closes immediately. Tetris also shows the hard-drop bonus in the score right away.
- Mini-games: the Rubik's Cube turn animation now rotates the whole layer (the face plus the 12 neighbouring stickers); the face itself previously spun the opposite way and snapped into place at the end.
- Mini-games: the quiz caches Kinopoisk search results and frame URLs for 7 days, so replays spend far less of the shared daily API quota; it no longer prints the correct answer to the console, and its option shuffle is no longer biased.
- Mini-games: Word Guess switches to the next puzzle at local midnight instead of UTC midnight; after visiting Word Guess the quiz panel no longer shrinks to a narrow column.
- Mini-games: Snake no longer freezes the page when the board fills up (a full board is now a win), 2048 tiles of five or more digits fit inside the tile, and the 2048 record is written only when it improves instead of on every move. Space and arrow keys again activate focused quiz and cube buttons.
- Mini-games: the games window follows the light theme (neutral tokens for the dialog, menu, tabs, sidebar and buttons; boards and pieces keep their colours), the six tabs fit on one line, and canvases render sharply on HiDPI screens.
- Keep Movie Details intact after saving or deleting a rating: the page no longer reloads the whole movie (which flashed the loader, reset scroll, and left the soundtrack on "Поиск саундтрека…", the Seasons tab hidden and the trailer missing). Only the personal controls refresh, while the live ratings listener updates the review list. A same-movie re-render, such as after a language change, restores the trailer, soundtrack, seasons, box office and refreshed provider ratings from the page's previous results without repeating those requests. A failed review deletion now shows an error toast.
- Stop the Kinopoisk/IMDb rating rail from showing an endless skeleton when only one provider has a rating, or when the background refresh fails or finds nothing; the missing value now shows "—". The Soundtrack tab also shows "Саундтрек недоступен" when the Spotify service cannot load, instead of staying on "Поиск саундтрека…".
- Escape quotes in Movie Details markup: `escapeHtml` now escapes `"` and `'`, and the poster, review avatars, collection icons, sequel posters, frames, reviewer IDs and scores are escaped in attributes, so titles with quotes and user-controlled profile photo URLs can no longer break out of an attribute. `Utils.linkify` no longer lets a quote in a comment URL end the link's `href`.
- Show runtimes under an hour as "45 мин" and whole hours as "2 ч" instead of "0 ч 45 мин" / "2 ч 0 мин".
- Improve Movie Details accessibility: the browser tab title and the page `lang` follow the open movie and interface language, the About/Actors/Awards/Facts/Seasons/Soundtrack tabs use `tablist`/`tab`/`tabpanel` semantics with arrow, Home and End navigation, and the `⋮` title and review menus have a Russian label and report `aria-expanded`. Escape closes an open menu and returns focus to its button. The Facts, Seasons and Soundtrack tabs and the Status, TMDB rating, Studios, Critics, Box office and Film crew labels now come from the locale files instead of hard-coded Russian.
- Make Movie Details, the player dialog and its restore dock keyboard-operable: buttons that only reacted to `mousedown` (Rate/Watch, retry, rating and announce dialogs, trailer close, title-menu and episode actions, "show all awards") and the shared tab/menu delegate now use `click`, so Enter/Space work and actions no longer fire on press. The minimized-player dock is a real button that receives focus on minimize, reviewer names are focusable links, and the player dialog opens with focus on Close.
- Keep player controls drawn over black video light in both themes (the progress bar and active control were near-black in the light theme), and show the light-theme loading skeletons for franchise and recommendations.
- Bring the player and episode states back to the monochrome contract: the episode picker button, picker scrollbars and the now-playing episode card no longer use the retired indigo or glows, watch-room buttons use SVG icons instead of font glyphs, and the visual-design test now rejects that indigo in `rgba()` form.
- Add a page-wide reduced-motion guard for Movie Details and its dialogs, fade dialogs out on close/minimize instead of hiding them instantly, animate the restore dock in, replace `transition: all` with explicit properties (fixing the broken back-button arrow transition), and drop the hidden backdrop blur and permanent `will-change` from the player shell.
- Polish player chrome: disabled episode buttons stay readable with their tooltip, picker and dock close targets grow to 32px, short windows no longer enlarge the source toolbar, the native timecode uses the interface font, and metadata row dividers are visible again.
- Speed up player source discovery when a provider mirror stalls: every parser request now has a hard network deadline (KinoGo 7 s, other parsers 8 s), KinoGo starts the next mirror after 1.5 s or on failure and aborts the losers once one answers, and the Watch path releases the best ready lower-priority provider after 6 s instead of waiting indefinitely for a pending higher-priority one.
- Recover HLS playback through one shared `HlsPlaybackFactory` for parser streams, direct/torrent streams in Movie Details, and the search video modal. Fatal decode errors are recovered in place (then one audio-codec swap); provider streams retry network failures with 1/2/4 s backoff, fail immediately on expired manifests (401/403/404/410), and then switch in place to the parser's next source (for example the Rutube embed after its direct HLS) or show the error state with Retry instead of waiting for the timeout. Torrent sessions keep retrying while the local service buffers.
- Stop offering a YouTube trailer as the KinoGo player when a page has no film player, so discovery moves on to other providers. Ex-FS keeps "Плеер Full HD" first and now adds other tabs as fallbacks when they embed a provider the extension supports; trailers and unknown players are still skipped.
- Show the playing rendition in automatic quality mode ("Авто · 720p") in the player settings menu.
- Stop player source search from getting stuck on "Ничего не найдено": parsers report a failed mirror or request as "no result", and that miss was cached for an hour, so "Повторить" replayed it. Only found results are cached now; parallel searches still share one request.
- Fix the Ex-FS, Rutube and Seasonvar adapters' fallback search on mount (used, for example, when a Seasonvar episode switch remounts the player): they expected an array and passed the Kinopoisk ID as the release year, so the single search result was ignored and the mount always failed with "no sources".
- Search player sources by the original title when the Russian title is missing or finds nothing on a provider: background discovery searched only `name`, so titles without a Russian name queried "undefined" while a manual source switch found them. Discovery and the manual switch now use the same title order.
- Make KinoGo search independent of mirror response order: only a confident match (exact title, year within one, requested season) ends the mirror race at once. A weak match waits up to 2.5 s for the other mirrors, then the highest-priority mirror's match is used. The first search after a page load also waits briefly for the last working mirror saved in storage instead of starting on the default one.
- Tighten title matching for KinoGo and Ex-FS with one shared whole-word matcher: "Дом" no longer matches "Домовёнок", sequel numbers must agree ("Джон Уик" ≠ "Джон Уик 3"), bracketed years are ignored and ё equals е. Ex-FS now ranks matches by year and exact title and rejects a non-exact title whose year differs by more than two years. KinoGo ignores a year from card text when the card shows several different years.
- Resolve Ex-FS search links against the provider site, so a relative link no longer becomes a `chrome-extension://` URL. Seasonvar's best-match search now shares the search cache with background discovery and receives the original title for ranking, so opening Seasonvar no longer repeats the same search request.
- Skip player embeds that have no video: a Venom embed (`…/embed/kp/<id>`, used by Ex-FS "Плеер Full HD" and KinoGo) for a film the service lacks still loads a page saying "К сожалению видео не найдено", so the extension showed it as a working player. Unsigned Venom embeds are now checked before mounting and dropped on HTTP 404/410 (network errors and timeouts keep the source), so a provider without a playable embed shows the extension's own "Источники не найдены" state with Retry.
- Keep less in memory and storage: Seasonvar caches at most 10 raw pages as HTML only (parsed on use) instead of 50 pages with parsed documents, and saving a source list prunes expired or unreadable `movie_sources_*` entries and keeps the 30 newest. Seasonvar playback state is posted only to the page's own origin.
- Make parser tracing opt-in: KinoGo, Seasonvar and Rutube debug logs (including KinoGo's per-candidate search trace) are silent unless `localStorage.setItem('movieExtension.debugParsers', '1')`; warnings and errors are unchanged.
- Improve HLS startup quality and memory use: streams are capped to the player's on-screen size (device pixel ratio included; manual quality choices are not capped), the played-back buffer is bounded to 90 s, and provider streams start from the last measured bandwidth (kept for 7 days, never from local torrent throughput) instead of hls.js' 500 kbps default.
- Stop restoring another title's playback position in Movie Details: the player's local resume key now includes the current movie instead of the shared page path, is disabled until a movie is known, ignores late saves after a title switch, and stays off for Seasonvar, whose position is restored by `ProgressService`. Resume inside provider frames is unchanged.
- Start cached embed sources without the HEAD preflight that delayed every Watch click by up to 2.5 s and missed expired tokens returned as 200; stale embeds are still recovered through the player's error/re-search state. Seasonvar no longer caches an empty playlist or season list after a transient provider failure, so the next request retries instead of showing no episodes for the cache lifetime.
- Escape and scheme-check scraped direct-video URLs and Seasonvar episode/translation markup so provider-supplied URLs or names cannot inject HTML into the player.
- Fix false semantic incompatibility rejection in `MediaAggregatorService` by checking non-empty seasons and explicit TV show flags rather than evaluating empty season arrays as series, allowing TMDB movies to enrich Kinopoisk entities correctly.
- Automatically heal warm franchise collection cache records and cached movie documents when verified mapping overrides conflict with stale cached IDs (e.g. Spider-Man 3 TMDB 559 mapped to Kinopoisk 840859 instead of 81692), purging poisoned warm cache entries and routing cards to the correct movie page.
- Prevent hybrid "Frankenstein" movie details aggregation when navigating via franchise collection cards (such as Spider-Man 3 loading Russian short film "Отражения") by enforcing cross-provider semantic compatibility checks (titles, release years, runtime duration, and entity types) before synthesizing movie DTOs in `MediaAggregatorService`, guarding external ID mapping collisions and auto-healing stale/poisoned reverse mappings in `IdMappingService`, and resetting movie state and DOM containers upon in-page navigation in `movie-details.js`.
- Fix movie wheel divider line geometry by replacing the conic-gradient overlay with an SVG vector overlay computed from unified sector boundary math, ensuring dividing lines run straight and radially exactly along sector seams from the outer wheel boundary to the central button with zero gaps, angle mismatches, or aliasing across any movie count.
- Show immediate progress on marathon action buttons while the server confirms a change, and keep the indicator visible across live list updates.
- Use rounded-square borders for the roulette gear and close buttons.
- Keep the rotating wheel inside its circular frame so it does not expand the roulette dialog or create scrollbars while spinning.
- Keep native Rutube and other direct-source timeline previews at the same 200 × 112 size as iframe previews; exclude preview videos from full-player layout styles so the frame and timestamp remain visible.
- Restore custom controls for KinoGo's Nextembed provider (including Diler 3) with the existing embed context and ad isolation; defer initial mounting until the preview class is ready.
- Render shared marathon titles as text; validate submitted posters on the server and load them only from supported HTTPS image hosts.
- Keep marathon covers visible by upgrading trusted legacy HTTP URLs and falling back to the Kinopoisk poster URL for the movie ID when a saved URL is missing or unavailable.
- Add keyboard controls and accessible selection state to the language picker; translate the subtitle appearance pane in English and Russian.
- Handle roulette poster failures through JavaScript so extension CSP does not block the fallback.
- Preserve the source site's HTTP Referer when opening supported Ex-FS/KinoGo provider frames, avoiding substituted Lift media and startup decode failures caused by missing embed context. Keep the provider's formats and timeline intact; isolate Venom advertising at its factory and preserve its original media element during source changes. Header rules apply only to marked frames initiated by this extension.
- Restore Seasonvar voiceover and translation picker options by parsing default playlists declared via inline script objects, preserving studio labels in translation titles, and syncing subtitle tracks upon episode switch.
- Keep the active season highlighted when opening the episode picker if season metadata stores its number as text.
- Scroll the season list to the active season when the episode picker opens.
- Restore the embedded player’s previous/next episode arrows when canonical episode navigation is enabled after the initial provider scan.
- Make the currently selected movie title in the shared marathon clickable and open its Movie Details page.
- Show the marathon roulette immediately while the server confirms the authoritative selected movie.
- Match text selection to the active neutral dark or light theme across extension pages.
- Prevent repeated navbar Enter events from replacing a query search with a blank search page.
- Keep the next-episode countdown working after source switches by moving it out of the player container that provider renders reset.
- Hide KinoGo/Ex-FS previous/next episode arrows for films; canonical episode navigation is now enabled only for series.
- Make the player close button and Esc fully close playback and release the active provider frame so audio cannot continue in the background; clicking outside the player or the new header "Свернуть" button minimizes it instead.
- Render the admin-only "Анонсировать" button from one shared template, fixing its misspelled label and colored emoji in the late admin-check path.
- Harden player messaging: the player cleaner accepts host commands only from the embedding extension page and reports back only to the extension origin, while Movie Details and watch rooms address frame commands to the frame's origin instead of `*`; pause confirmations are bound to the paused frame.
- Reject non-web provider, trailer, and Spotify embed URLs and escape frame attributes and player placeholders, so scraped URLs or titles cannot inject attributes into player markup.
- Replace the watch room's native browser prompts with an in-player invite popover: "Войти" opens a code field with inline errors, "Код" shows the owner's invite code with a copy button and a manual-copy fallback when clipboard access is denied, and Esc closes it. Watch room button titles no longer call the rooms a test feature.
- Show player source status on the source buttons: a spinning ring while loading, a filled dot while playing, and a "×" with a dashed border for unavailable providers, with the state also in the button title and screen-reader text. The unexplained icon before the source rail is replaced by an "Источник" label, and English player labels are localized.
- Show the loader instead of an empty "0:00 / 0:00" timeline and play button while provider media is still fetching; the timecode appears once the media reports a duration, and idle sources that wait for a click keep their play button.
- Style the provider episode arrows from the cleaner stylesheet instead of inline styles, removing their blue hover accent and adding permanent accessible names.
- Tidy the Movie Details page: the text title stays visible below title artwork, since a logo can be in another language than the page (an English logo for a Japanese film left the Russian title empty); empty slogan and genre rows are omitted; metadata labels no longer mix trailing colons; English TMDB country names are shown in the page language; vote counts use locale formatting ("2,2 тыс." instead of "2.2k") and The Numbers amounts match Kinopoisk money formatting; small vote and finance figures use the UI font with tabular digits.
- Make "Смотреть" the only primary action, with "Оценить" as a secondary button, give studio logos a neutral light plate in both themes so dark wordmarks stay readable, and replace the page's green/amber/red literals with semantic success/danger or neutral tokens.

### Refactor

- Remove dead code from the Ratings page: the never-called movie details modal (`showMovieDetails`, its markup and `.ratings-detail-modal` styles), the unused `enrichRatingsWithMovieData` and `toggleWatchlist` methods, the `allRawRatings` copy that was updated but never read, the unused cache lifetime constant, mode flag and debug hooks, a `console.trace` on every load, and the cached user list that was rebuilt anyway. The cached first render no longer sets up pagination of its own. A legacy `?collection=` link now redirects before the page does any work.
- Split the 2,000-line `GamesModal.js` into per-game modules under `src/shared/games/` (`TetrisGame`, `SnakeGame`, `Game2048`, `MovieQuizGame`, `AudioFx`, plus the `gamesI18n` helper); `GamesModal` keeps only the launcher, sidebar, overlays, keyboard and gesture routing and re-exports the games for existing importers.
- Render Movie Details review cards from one `renderRatingCardInnerHtml()` for both the initial list and live listener updates, replacing two diverged copies (one built the default reviewer name by rewriting the "Sign In" translation).
- Route Movie Details keyboard handling through one `MovieDetailsModalStack` (`src/pages/movie-details/ModalStack.js`): Escape and Tab precedence for the announcement, review reader, torrent disclosure, watch room invite, episode picker, trailer, rating, player, and comment reaction picker is now declared as ordered layers instead of two document-level `keydown` chains, with the same closing order as before.
- Make `MovieDetailsPlayerSurface` (`src/pages/movie-details/PlayerSurface.js`) the only Movie Details writer of `#videoContainer`: frames, native wrappers, placeholders, the poster fallback, and resets now share one owner with built-in URL validation and attribute escaping, instead of about ten direct `innerHTML`/`appendChild` writes.
- Move the player dialog's visible state (open, minimized with the restore dock, picture-in-picture, hidden, scroll lock, focus hand-off) into `MovieDetailsPlayerModal` (`src/pages/movie-details/PlayerModalController.js`); Movie Details keeps only playback teardown.
- Move the torrent workspace (MediaPlayer picker, source ranking and filters, saved downloads library, torrent playback status and session, about 1,600 lines) out of `movie-details.js` into `src/pages/movie-details/TorrentSourcePanel.js`. The methods are moved unchanged and installed onto `MovieDetailsManager`, which refuses to overwrite an existing page method.
- Move the watch room header UI (create/join/invite controls, invite and members popovers, provider hand-off) into `src/pages/movie-details/WatchRoomPanel.js` and the About-tab metadata formatting (finance and The Numbers chart, status, studios, critic scores, vote counts, labels, localized countries) into `src/pages/movie-details/MetaRenderer.js`, using the same verbatim-move installer. `movie-details.js` shrinks from about 14,240 to 11,935 lines across the page modules.

### Docs

- Add root agent instructions requiring README changelog updates for meaningful changes, with pending entries kept separate from authorized releases.
- Define proportionate verification and clarify that historical deployment notes require current evidence.
- Correct the storage guidance to reflect the existing unlimitedStorage permission.
- Align the README version badge with the 1.3.5 manifest.

</details>

<details>
<summary><strong>1.3.3</strong> — Firebase release pipeline recovery</summary>

### Fixes

- Validate the Firebase Actions service-account secret before creating a draft release.
- Authenticate Firebase Hosting cleanup without service-account self-impersonation.
- Resume an existing draft release and replace its assets safely after an interrupted run.
- Document the required `FIREBASE_SERVICE_ACCOUNT` repository secret.

</details>

<details>
<summary><strong>1.3.2</strong> — playback-aware updater confirmation</summary>

### Features

- Add a Movie Details action for adding films to the Random pool.
- Add Russian and English audio filters to the torrent release picker.
- Label each release with detected audio language and release quality.
- Rank WEB-DL, BluRay, and Remux releases above CAM/TS results.
- Use MediaPlayer release metadata with a legacy title-based fallback.
- Recognize Russian Dub, MVO, and HDRezka audio markers in legacy releases.
- Show the release year in each torrent source card.
- Keep the packaged MediaPlayer integration aligned with aggregate Jackett search.
- Add Settings controls for viewing, activating, disabling, and checking configured Jackett indexers.
- Add Configure and Delete actions for configured Jackett indexers in Settings.
- Proxy Jackett indexer settings through MediaPlayer while masking credentials.
- Keep Jackett credentials, cookies, locators, and remote provider URLs outside the extension.

### Fixes

- Ignore inaccessible third-party tabs when checking playback.
- Ask before manually updating while media is playing.
- Keep automatic updates deferred until playback is safe.
- Prevent concurrent Setup windows and concurrent replacement operations.
- Reject stale Setup executables that would downgrade the installed updater.
- Recover interrupted replacement operations from one temporary recovery directory.
- Remove staging, recovery, and operation-input files after confirmation.
- Register the updater for both Chrome and Edge user-level Native Messaging.
- Verify the activated manifest version before confirming an update.
- Report the installed extension and updater versions through Native Messaging.
- Require one-time migration to the current Setup before using the hardened updater.
- Explain the one-time Setup migration directly in the settings status message.
- Register one-time Windows recovery before replacing the extension folder.
- Retry locked staging and recovery files instead of accumulating backups.
- Serialize startup reconciliation before background release checks.
- Keep long-running native operations observable through a persistent alarm.
- Reload after native replacement and retain polling until activation is confirmed.
- Export bounded updater diagnostics with network timings and native-host status.
- Limit metadata requests to 30 seconds and native-host requests to 20 seconds.
- Retry transient metadata failures up to three attempts and display failed update checks in settings.
- Bound native ZIP downloads to ten minutes with a thirty-second read idle timeout.
- Show failed and completed update states instead of leaving a stale started message.
- Preserve the native replacement error when rollback is required.
- Require updater 1.1.4, which enables WinForms cultures, replacement diagnostics, and the Firebase ZIP fallback.
- Disable invariant globalization for WinForms keyboard-layout handling.
- Create the recovery parent directory before replacing a fresh installation.
- Close open extension pages from the service worker before replacing the unpacked folder.
- Synchronize native operation state before rendering the settings update status.
- Include the last directory-move error in the native updater journal for diagnostics.
- Retry Jackett admin actions through a local UI session after an API-key challenge.
- Keep in-progress torrent searches from showing a false "no releases" message.
- Ignore stale series progress restores after an explicit episode switch.

### Docs

- Document Windows installation, one-time Setup connection, automatic updates,
  and diagnostics export.
- Document indexer selection setup and the limits of its configuration check.
- Document the plan to prevent stale series episode restoration after switching.

</details>

<details>
<summary><strong>1.3.1</strong> — проверка обновления с 1.3.0</summary>

### Fixes

- Publish a signed release for validating the 1.3.0 to 1.3.1 update path.
- Keep the Windows Explorer-compatible ZIP archive validation in the release pipeline.

</details>

<details>
<summary><strong>1.3.0</strong> — provider-key endpoint deployment</summary>

### Features

- Add optional 5000-character movie reviews with bounded previews and a full reader.
- Integrate review previews into rating cards without a nested card surface.
- Use the themed surface for the full review reader modal.
- Preserve rating aggregates and compact caches during review-only edits.
- Add review reports with Firestore-validated target metadata.

- Add signed GitHub ZIP updates through Native Messaging with automatic and manual installation.
- Replace the stable unpacked-extension folder without persistent backup directories.
- Create Windows Explorer-compatible release ZIPs with root-relative archive paths.

- Keep torrent playback above the release browser with accessible in-modal scrolling.
- Restore player focus after torrent selection and keep the modal above navigation.
- Show durable per-film torrent downloads after reopening Movie Details.
- Add pause, resume, retry, play, delete, progress, speed, peers, and ETA actions.
- Preserve downloaded torrent pieces when a user pauses an active movie download.
- Add panel-local torrent quality filters and sorting by seeds, quality, and size.
- Add an optional MediaPlayer torrent source picker for film playback.
- Add a MediaPlayer setup gate for enablement, install-folder selection, and verification.
- Support Native Host folder selection and installation verification.
- Hide MediaPlayer setup controls while the integration is disabled.
- Add MediaPlayer retention settings with a seven-day default and a Never option.
- Pair with MediaPlayer through Native Messaging and keep Jackett credentials local.
- Show bounded torrent metadata and monitor playback download progress.
- Negotiate browser codecs for remux-first torrent playback through MediaPlayer.
- Advertise browser AV1/fMP4 support so compatible 4K video is copied without downscaling.
- Keep AV1 disabled when browser capability detection is unavailable.
- Send codec capabilities when reopening saved downloads as well as starting new torrents.
- Show HLS-ready duration separately from torrent download percentage.
- Wait for a mode-aware playback buffer before starting torrent video autoplay.
- Show whether fallback preparation affects only audio or only video.
- Poll incremental torrent search results and append bounded batches while indexers continue.
- Fix torrent source visibility for films with empty season metadata.
- Bound Native Host pairing waits and surface bridge timeout errors.
- Allow cold Jackett searches to finish before the client timeout.
- Allow slow Jackett aggregate searches to finish before the client timeout.
- Clarify torrent download progress separately from the available playback time.
- Show growing HLS playback duration beside torrent speed, peers, and download ETA.
- Replace the Torrent status strip with a unified inline workspace for active and saved downloads.
- Add progressive 10-item release reveal with accessible disclosure and active-download actions.
- Reuse one native player for delayed torrent HLS sources and preserve its lifecycle.
- Expose available HLS audio and subtitle tracks in the shared player settings menu.
- Add an isolated, lazy timeline hover preview that never seeks the main video.
- Add persistent subtitle appearance controls for size, color, position, offset,
  background opacity, and text shadow.
- Apply saved subtitle appearance changes to supported native captions in an open player.
- Move subtitle appearance controls into the player's Subtitles menu for in-context changes.
- Release the first priority-safe parsed source before slower providers finish.
- Continue background source discovery and persist the final normalized provider set.

- Add an optional cursor-driven sphere view for exploring rated movies with local magnification.
- Add 24-hour poster caching and non-overlapping radial cursor-focus behavior.
- Add gradual focus-priority poster loading with a bounded per-frame budget.
- Restrict Canvas poster decoding and drawing to a maximum 32-item cursor focus group.
- Keep the focus field gently moving while preventing peripheral image loads during sweeps.
- Persist poster bytes across page reloads through the extension-origin cache and background fetch.
- Normalize poster cache keys and version cache metadata for reliable 24-hour reuse.
- Cancel poster requests that leave the focus group and pause the renderer in hidden tabs.
- Use a fixed radial falloff with a 4x center and base scale beyond 1.25 lens radii.
- Add live `k1`, `k2`, radius-scale, and strength controls for radial-lens calibration.
- Deform all 255 Canvas cells while keeping poster loading bounded to the focus group.
- Use LUT-backed inverse hit-testing with monotonicity, derivative, boundary, and round-trip guards.
- Transform the local dot field with the same radial map while keeping the outer CSS field static.
- Use a rectangular focus surface without a circular lens overlay or circular clip.
- Use a rectangular `Сетка / Фокус` mode switcher without pill-shaped corners.
- Keep the selected film as a subtle idle focal point after the pointer leaves the canvas.
- Restore the flat grid when the selected film is cleared and keep hover focus prioritized.
- Show selected movie previews, full details actions, and an accessible movie-list fallback.
- Preserve the grid as the default view with responsive touch and reduced-motion support.
- Fix poster loading so new exploration items do not stack in the upper-left corner.
- Document the Canvas exploration architecture and implementation sequence.
- Add Canvas layout, pointer, and selection contract coverage.

- Add an action-led admin ID workspace that opens the active queue and requires
  Kinopoisk candidate verification before a manual TMDB mapping can be confirmed.
- Share admin-verified TMDB→Kinopoisk mappings through Firestore for authenticated users,
  with conflict-safe publication of existing local mappings.
- Enforce one-to-one shared ID links with transactional Firestore reverse locks, strict cloud
  record validation, and stale-cache eviction after a shared mapping is removed.
- Add the server-only watch-room access foundation: RTDB ACL gates, room rules,
  public-index query limits, and an opt-in provider sync capability contract.
- Provision an isolated staging RTDB target and durable room/invite lifecycle outbox.
- Add private staging room controls with one-time invite codes and host-only
  KinoGo timeline synchronization.
- Add a server-verified controller role: the owner may grant or revoke shared timeline
  control for the invited participant while source, invite, and role authority stay owner-only.
- Show a persistent owner copy-code control and live room-member list backed only by
  RTDB membership and presence updates.
- Synchronize the creator's parser-provider choice before applying the room timeline,
  without storing or transmitting embed URLs.
- Support the same room bridge for iframe providers and Rutube's direct native-video
  mount, including a bounded wait while a player is attaching.
- Restore Rutube's native HLS player as the preferred mount; use the embed player only
  when no direct source is available.
- Surface Rutube HLS variants in the existing native-player quality menu, with
  user-facing labels and an automatic adaptive-bitrate mode.
- Add official Rutube iframe room synchronization with owner-published public video IDs,
  exact viewer source selection, and no shared balancer URL or private-access data.
- Let a reviewer mark a selected part of their review as a concealed spoiler.
- Avoid staging ACL-outbox writes because the room endpoint already mirrors RTDB access
  synchronously, and rebind room telemetry whenever KinoGo replaces its media element.
- Keep staging room persistence server-only in Firestore and mirror membership ACLs to
  the isolated RTDB target before a client subscribes.
- Raise staging rooms to 10 total participants with 9 invite redemptions.
- Add per-connection RTDB presence with stale detection and heartbeat.
- Restore room sessions after transient RTDB disconnects without a new join.
- Isolate V2 presence connections from legacy clients and make room creation retry-safe.
- Publish 10-person room capacity and reconnect presence changes to Firebase.
- Deploy a bounded daily cleanup for expired staging rooms with a 50-room cap and one retry.
- Publish the provider-key management function to us-central1.
- Migrate 3 Kinopoisk credentials into the per-key Secret Manager registry.
- Show aggregate remaining quota for active provider keys in the admin header.
- Add TMDB to the managed provider registry and migrate its legacy server token.
- Route TMDB requests through active registry keys with safe rotation on rejection.
- Separate Kinopoisk daily quota from TMDB's non-numeric rate-limit status.

### Fixes

- Repair missing rated-film projections and prevent client-side aggregate drift.
- Deploy Firestore guards that reserve rating aggregate fields for server-owned writes.
- Route restored torrent selections to the torrent workspace instead of an external-protocol iframe.
- Retry transient progressive HLS failures while a torrent is still downloading.
- Keep completed torrent percentage separate from actual HLS playback readiness.
- Collapse visually identical torrent releases across indexers before display.
- Hide empty playback status containers and use a compact active-download status card.
- Keep torrent quality filters visible when the selected quality has no releases.
- Surface probing, remux, and fallback-transcode states instead of a generic spinner.
- Use the shorter startup buffer for audio-only fallback preparation.
- Label torrent ETA as time to full download instead of confusing it with video duration.
- Link playback sessions to canonical download cards to prevent duplicate torrent entries.
- Keep playback failures separate from active torrent download failures.
- Mark torrent cards as stale and back off polling when the local MediaPlayer is unavailable.
- Recover torrent/download progress automatically after the local service returns.
- Cancel obsolete MediaPlayer polling requests during torrent monitor teardown.
- Cover MediaPlayer polling backoff and cancellation with regression tests.
- Prevent duplicate player wrappers after delayed torrent source mounting.
- Stop timeline preview fetching and clear stale frames on leave or source teardown.
- Restore previous and next episode actions through the trusted canonical player bridge.
- Keep the center Play action mathematically centered while isolating its optical glyph offset.
- Optically center the lower Play triangle with leftward and upward path corrections.

- Revoke MediaPlayer playback sessions when the player is destroyed.
- Handle missing MediaPlayer, missing TMDB identity, and unavailable indexers in the picker.
- Extend the Native Host folder-picker timeout while users browse for an installation.
- Fix the dirty Settings save button contrast against the primary gradient.

- Execute native HLS quality actions directly instead of clicking a missing provider control.
- Bind IMDb automatic lookup to the same pending queue shown in the admin workspace.
- Synchronize play, pause, and seek in both directions between the owner and controller.
- Keep audio, subtitles, quality, volume, and playback speed local to each room participant.
- Map Rutube ready, playback-state, current-time, and seek events into the existing
  room timeline while rejecting malformed or cross-origin player messages.
- Clear the role-change progress message after a successful room role update.
- Route create, join, copy-code, and members actions through one reload-safe room control handler.
- Prevent a controller timeline update from remounting the owner's already selected source.
- Distinguish empty, previewed, and selected movie ratings by star fill and clear status text.
- Surface a cancelled room-state subscription so viewers receive the exact RTDB error.
- Apply room state immediately when the viewer already has the creator's source ready.
- Complete a viewer source switch only after the replacement player confirms readiness.
- Retry early iframe readiness probes and serialize coalesced host room-state updates.
- Arm presence cleanup before recording the user as online.
- Preserve watch-room HTTP status and error codes for terminal 409 handling.
- Expand expired-room cleanup to 10 members while retaining one invite document.
- Clear the room-code copy confirmation automatically and preserve participant names.
- Reuse the local profile-display cache in room presence and remove the duplicate room count.
- Fall back to the visible profile name when Auth and cache metadata are empty in a room.
- Permit bounded presence display names in RTDB so generic viewers update live.
- Document a bounded daily cleanup plan for expired staging watch rooms.
- Harden the cleanup plan with bounded retry, failure isolation and anomaly handling.
- Require local room expiry detach and bounded logs before scheduled cleanup runs.
- Keep expiry detach write-free under expired RTDB rules and retain normal presence removal.
- Keep cleanup observability to bounded logs; defer custom metrics and alerts pending budget approval.
- Close expired or server-deleted room sessions locally without an RTDB write or room restore.
- Wait briefly for Firebase Auth restoration when a user creates or joins a room immediately after page load.
- Preserve the browser Window receiver when arming or clearing a room-expiry timer.
- Keep Search usable during Firebase delays and recover late collections or source-load failures.
- Allow the stable extension origin to call the private staging watch-room endpoint.
- Permit an approved room member to atomically write only their validated presence record.
- Hide inactive room controls so a connected room cannot be mistaken for a new session.
- Keep rooms session-scoped after a reload; entering again requires an active invite.
- Re-subscribe a remounted provider iframe to its active room so host play, pause, and seek events continue to synchronize.
- Trace room subscription, player telemetry, RTDB publication, and viewer application in the browser console without extra database writes.
- Restore the administrator menu on catalog pages by loading the profile service.
- Return unauthenticated provider-key requests as 401 instead of 500.
- Preserve a safe admin authorization error contract for the key-management UI.
- Normalize Secret Manager project-number references during provider-key access.
- Restore live Kinopoisk proxy and admin key test/quota operations after migration.
- Read exact Kinopoisk key quotas from the non-billing `/v1.5/token` response.
- Ignore stale pre-migration Kinopoisk cooldown state after proxy recovery.
- Keep loaded comments visible when a same-film detail view replaces its DOM.
- Reduce main-thread work while loading similar films.
- Bound the Kinopoisk similar-film parser queue and request to 3.5 seconds before fallback.
- Defer offscreen recommendation poster decoding.
- Keep deferred recommendation posters outside the initial decode burst on short carousels.
- Add granular scraper and recommendation render timing telemetry.
- Restore readable report URLs and resolved-state labels on dark admin surfaces.
- Keep disabled MovieDetails tabs and announcement controls readable in both themes.
- Stop recurring missing-icon requests by routing admin and search fallbacks through IconUtils.
- Prefer canonical numeric personal ratings when incomplete legacy records have the same movie ID.
- Configure the isolated watch-room RTDB in the versioned Firebase client config so Git installs can create rooms.
- Allow a signed-in user to bootstrap their missing canonical comment-reaction document inside a transaction.
- Require provider bridge acknowledgements to match the active frame, origin, provider, season, and episode.
- Reject stale overlapping episode bridge responses before they can change playback.
- Require cleaner-side provider DOM confirmation before returning `APPLIED`.
- Label native HLS quality choices from manifest heights instead of guessed provider ladders.
- Remove the legacy embedded episode-list button from the default player path.
- Retire the legacy episode-picker emergency flag and empty toggle listener.
- Avoid caching empty parser source results as successful video discovery.
- Stream parser results into source preloading while preserving provider priority order.

### Docs

- Document MediaPlayer service-health recovery and stale download-state handling.
- Document staged ratings recovery, server-owned aggregates, and integrity monitoring.

- Add a unified player parsing, performance, quality, and episode-picker audit plan.

- Document the approved unified Torrent workspace redesign and its state matrix.
- Document the plan to retire the ratings Focus mode and preserve the default grid.
- Add a durable migration plan for shared TMDB–Kinopoisk identity mappings.
- Define the Yin-Yang monochrome visual contract and CSS ownership rules.
- Document approved color exceptions and the dark/light visual review checklist.
- Define and harden the private watch-room plan: RTDB-confirmed activation, indexed
  repair queues, recoverable approval gates and low Firebase usage.
- Harden the comment/review plan with aggregate, cache, moderation, and rollout gates.

### Refactor

- Remove the experimental ratings Focus mode and keep the ordinary grid as the only view.
- Remove the retired Canvas renderer and sphere-only poster loading bridge.
- Delete the retired 24-hour sphere poster cache namespace without touching other caches.
- Start the canonical neutral token migration for shared, Home, and Catalog UI.
- Add an automated visual design contract for palette and focus-token regressions.
- Extend neutral interaction states across MovieDetails, Player, Profile, Search,
  Admin, Ratings, Watchlist, MovieCard, and PersonDetails affordances.
- Make canonical theme tokens take precedence over legacy page-local accent aliases.
- Normalize Random, Collection, Popup, and external watchlist state affordances.
- Expand the visual contract guard to cover all migrated page and shared scopes.
- Neutralize residual Admin, MovieDetails, MovieCard, and report-widget chrome.
- Raise dark/light muted-text contrast above 4.5:1 and retire generic popover tokens.
- Classify every source stylesheet in the visual contract test.

</details>

<details>
<summary><strong>1.2.10</strong> — compact reaction picker</summary>

### Features

- Hide unused reaction choices behind a compact add-reaction picker.
- Show active and already-used reaction counts in the comment row.
- Close the reaction picker on selection, outside click, or Escape.
- Center the add-reaction icon geometrically inside its circular button.
- Add a shared Firestore-backed emoji catalog with admin add/remove controls.
- Publish custom reaction labels and IDs to all compatible clients with bundled fallback defaults.
- Preserve custom reaction labels when a locale has no translation key.
- Add Firebase Storage images for custom shortcode reactions with text fallback.
- Support file selection, drag-and-drop, and Ctrl+V image paste in the admin panel.
- Reposition the reaction picker above the trigger when the viewport has no room below.
- Keep the reaction picker anchored inside movie detail cards and modals.
- Remove the distracting yellow border from active reactions.
- Increase reaction emoji visuals by 5%.
- Contain custom reaction images inside their visual bounds.
- Hide reaction counts inside the emoji picker.

</details>

<details open>
<summary><strong>1.3.0</strong> — content discovery, rating enrichment, and calendar integration</summary>

### Features

- Filter out promotional videos, trailers, and gameplay showcases from discovery carousels and categories.
- Exclude video game promos and behind-the-scenes titles across TMDB discovery and Home candidates.
- Add title-based IMDb search suggestion parser and fallback for unreleased or unlinked titles.
- Add schema.org JSON-LD structured data rating parser to ImdbParsingService for enhanced accuracy.

### Fixes

- Require a trusted Ex-FS save click and deduplicate legacy ratings in reads and aggregates.
- Enforce one canonical rating document per user and movie; reject duplicate and forged creates.
- Route Calendar TMDB requests through TMDBService proxy when client API keys are absent.
- Update CalendarService to retrieve tracked items via FavoriteService and local cache.
- Add TMDBService script tag to calendar.html for global service discovery.
- Support Kinopoisk and TMDB ID navigation in Calendar episode and premiere cards.
- Preserve chronological reaction order on comments by appending new reactions to the right.
- Retain existing active reactions in place and remove zero-count reactions cleanly.
- Fix visual busy-state loss and click dropping during optimistic reaction updates.
- Store chronological reaction order server-side in derived reaction summaries.
- Fix optimistic count mutation delta calculation on toggle on/off.
- Fix reaction picker cutoff by enforcing a compact 6-column grid and safe non-negative left offset.
- Center reaction picker alignment relative to the add-reaction trigger button.
- Replace text-based chevron in the box office chart with a clean vector SVG icon.
- Fix box office chart Y-axis layout, font size, contrast, and padding for optimal readability.
- Fix reaction interaction on own comments by ensuring comprehensive movie ID fallback resolution.
- Enable reactions on all ratings even when no text comment is provided.
- Add sign-in warning toast on unauthenticated reaction clicks in Search.
- Expose native TMDB IMDb IDs and unblock direct IMDb rating enrichment when KP ratings are missing.
- Fix admin comment reaction preview layout by constraining asset image overflow and sizing.

### Refactor

- Clean up unused legacy Firestore REST helpers from background service worker.

</details>

<details>
<summary><strong>1.2.9</strong> — TMDB proxy hardening</summary>

### Features

- Add admin Firestore usage cards for storage, reads, and writes.
- Add a protected Cloud Monitoring bridge for admin usage metrics.
- Deploy the Firestore usage endpoint to us-central1.
- Add an admin API-key registry with add, test, enable, disable, revoke, and quota controls.
- Store provider credentials as per-key Secret Manager versions with safe Firestore metadata.
- Rotate active Kinopoisk credentials through a bounded server-side key pool.

### Fixes

- Harden admin controls, keyboard navigation, mobile layout, and auth/report states.
- Hide protected admin navigation before authorization and stabilize the denied state.
- Add dialog semantics, focus management, and complete Russian labels to admin auth.
- Keep admin tables visible during refresh and add retryable section error states.
- Keep Firestore usage failures localized without exposing provider error details.
- Localize admin table counters, actions, fallbacks, and destructive dialogs.
- Distinguish invalid-email feedback and associate auth errors with their fields.
- Move the mobile report trigger into a bottom safe area below protected-state alerts.
- Route TMDB requests through Firebase Functions when the local secret config is absent.
- Keep the TMDB token in Firebase Secret Manager instead of exposing it to the extension.
- Remove runtime references to the ignored local TMDB config file from extension pages.
- Treat the Firebase TMDB proxy as a configured discovery provider without a local token.
- Normalize object-shaped genres in popup rating cards.
- Keep legacy rated movies visible when pagination fields are missing.
- Resolve popup rating titles when cached and rating movie IDs use different types.
- Repair visible legacy rating cards that lack cached movie metadata.
- Keep rated movies visible when their aggregate average is stale or missing.
- Normalize legacy string movie IDs in rating and aggregate queries.
- Recover popup movie metadata from legacy localStorage when the KP API is unavailable.
- Route Kinopoisk API requests through an authenticated Firebase proxy backed by Secret Manager.
- Provision the temporary Kinopoisk API secret version used by the proxy rollout.
- Keep the random-page error icon centered with its message.
- Restore three orphaned rated movie projections with metadata and aggregates.
- Promote cached movie metadata when a rating caller omits movieData.
- Preserve complete descriptions and posters during ratings cache hydration.
- Preserve movie metadata from the ratings cache during local hydration.
- Document the ratings projection integrity and prevention plan.
- Render ordered search cards before optional personal-state hydration.
- Batch personal ratings and bookmark lookups for search chunks.
- Ignore stale searches and abort superseded provider requests.
- Add end-to-end search timing traces across page, provider, queue, iframe, and DOM.
- Expose timeout, scraper, fallback API, and personal hydration durations.
- Preserve parser order while resolving complete Kinopoisk card entities.
- Keep the search loader visible until posters and metadata are ready.
- Reuse the active search loader to prevent duplicate loader flashes.
- Bound and parallelize recommendation ID mapping fallbacks to keep similar films responsive.
- Add parser-first Kinopoisk `/like/` recommendations with preserved order and API fallback.
- Upgrade Kinopoisk recommendation posters to bounded high-resolution variants and invalidate stale cache.
- Add emoji reactions to comments with optimistic, per-user toggles.
- Allow up to three different reactions per user on each comment.
- Aggregate reaction counts server-side without changing rating aggregates.
- Add shared accessible reaction controls and theme-aware comment styling.
- Make reaction updates transactional across tabs and mixed client versions.
- Validate each reaction's movie identity against its rating document.
- Keep legacy scalar reaction fields as a compatibility mirror during rollout.
- Localize reaction labels and improve keyboard/busy states.

### Docs

- Document the Secret Manager API-key registry, admin controls, and quota semantics.

### Refactor

- Align MovieDetails action button text with the page base type scale.
- Remove duplicate shared CSS imports that overrode canonical popover tokens.
- Add regression contracts for single shared CSS ownership across page surfaces.
- Keep generic `.btn-primary` styling under a single shared CSS owner.
- Migrate profile primary actions to the shared `.btn` base.
- Add a contract test that rejects duplicate generic button owners.
- Unify generic `.btn` and `.btn-secondary` ownership in shared components.
- Scope Search modal button styling and name the Random pool variant explicitly.
- Migrate Profile secondary actions to the shared button base.
- Move base button active and responsive rules into the canonical component owner.
- Strengthen the CSS owner guard to inspect selector lists and nested media rules.
- Remove duplicate base button interaction and responsive declarations.
- Unify accent, ghost, and danger button ownership in shared components.
- Remove page-level semantic button overrides from ratings, watchlist, settings, and modals.
- Add semantic danger button tokens and migrate Random pool cleanup to the shared button base.
- Name the MovieDetails dashed review control as an explicit local variant.
- Remove unused legacy `.movie-actions` and `.action-btn` style owners after MovieCard migration.
- Centralize Movie Details and Search action layout under the shared CSS owner.
- Add a contract guard for shared movie action group ownership.
- Route Home and PersonDetails cards through the canonical MovieCard renderer.
- Retire duplicate legacy movie-card CSS and runtime fallback owners.
- Restore Collection removal through the canonical MovieCard action menu.
- Harden MovieCard menu keyboard semantics and shared outside-click lifecycle.
- Retire stale class-based card action handlers and styles.
- Add Collection removal interaction regression coverage.
- Route Collection delete confirmation through the shared modal shell.
- Add a contract test for shared modal ownership and scoped variants.
- Route Ratings detail dialogs through the shared modal shell and scoped variants.
- Route Admin delete dialogs through the shared modal shell.
- Scope Profile edit and cropper dialogs on top of the shared modal shell.
- Scope Search detail modal sizing on top of the shared modal shell.
- Move Collection and Watchlist dropdown shell ownership to shared components.
- Migrate simple rating dialogs to the shared modal shell across Favorites and lists.
- Migrate Settings language dropdown markup to the shared dropdown contract.
- Add modal and dropdown contract coverage for the migrated page variants.
- Scope MovieDetails overlay backdrop styling to its explicit page variant.
- Remove duplicate modal overflow rules from the shared overflow-fixes layer.
- Scope page light-theme dropdown variants beneath their owning page roots.
- Centralize popup/Search menu-item interactions under the shared menu owner.
- Move popup average-score tooltip surface styling to the shared tooltip owner.
- Centralize Popup and Search popover surface geometry with scoped visual tokens.
- Scope Navigation and Profile dropdown items beneath their owning containers.
- Add popup surface contracts and standardize Search dialog accessibility attributes.
- Route player volume, settings, and episode-picker popovers through `.popover-surface`.
- Remove duplicate player-cleaner inline surface declarations.
- Add player surface contract coverage for host and iframe-safe popovers.

### Docs

- Document the admin-panel visual, functional, responsive, and accessibility audit.

### Features

- Add signed GitHub ZIP metadata and a Native Messaging updater for Windows.
- Add a one-time setup mode with automatic staging and activation checks.
- Add automatic-update settings with deferred and failure states in the popup.
- Add a direct Setup download action when the Native Host is not connected.
- Retry waiting updates automatically after playback becomes safe to replace.
- Distinguish update retry errors from failed installation states.
- Guard the updater with exact origins, version gates, size limits, and operation locks.
- Serialize confirmation and safely replace the active install after validation.
- Run regression tests and publish release assets through a draft release pipeline.
- Fail release packaging when the archive contains local configuration or build errors.

</details>

<details>
<summary><strong>1.2.8</strong> — documentation cleanup</summary>

### Docs

- Reorganize README into concise product, setup, architecture, and security sections.
- Make each release entry independently collapsible with native HTML details blocks.
- Add a centered badge strip for the manifest, version, stack, author, and license.
- Set the extension and package metadata version to 1.2.8.

</details>

<details>
<summary><strong>1.6.0</strong> — maintenance hardening</summary>

- Fix crew accordion lifecycle and normalize structured genre values in rating UI.

</details>

<details>
<summary><strong>1.5.7–1.5.9</strong> — player and metadata hardening</summary>

- Harden playback selection, provider switching, metadata normalization, and cached
  identity recovery across MovieDetails and parser flows.

</details>

<details>
<summary><strong>1.5.0–1.5.6</strong> — player, seasons, and recommendations</summary>

- Add structured seasons and episodes, resume/history state, provider-aware episode
  selection, recommendations, and related MovieDetails improvements.

</details>

<details>
<summary><strong>1.4.0–1.4.9</strong> — identity, catalogue, and admin tooling</summary>

- Add TMDB/Kinopoisk identity recovery, catalogue pagination, franchise navigation,
  recommendation mapping, approval workflows, and parser regression coverage.

</details>

<details>
<summary><strong>1.3.0–1.3.9</strong> — playback UX and content discovery</summary>

- Add the host season/episode picker, native provider bridges, franchise and
  recommendation sections, card rating enrichment, and expanded discovery pages.

</details>

<details>
<summary><strong>1.2.7–1.2.9</strong> — ratings, profiles, and cache reliability</summary>

- Improve rating pagination and aggregates, profile dashboards, provider rating
  refresh, cache recovery, and movie-details rendering reliability.

</details>

<details>
<summary><strong>Earlier releases</strong> — core product foundation</summary>

- Add authentication, profiles, ratings, reviews, watchlists, favorites, custom
  collections, external-site controls, themes, playback, and the first admin tools.

</details>
