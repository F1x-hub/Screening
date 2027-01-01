**English** | [Русский](README.md)

# How to install Screening

You need a Windows computer, the Chrome browser and five minutes. Follow the steps in order and
compare with the pictures. The version number in them may differ from yours.

The installer speaks only Russian. Every button you need is named here as you see it, with its
meaning in English.

## 1. Download the installer

### [⬇ Download ExtensionHubSetup.exe](https://github.com/F1x-hub/ExtensionHub/releases/latest/download/ExtensionHubSetup.exe)

When the file has downloaded, click it in the top right corner of Chrome.

![The downloaded file in Chrome](en/1-download.png)

## 2. Let it run

Windows may show a blue window. It does this for programs without a paid digital signature.
Click **More info**, then **Run anyway**. If there is no such window, go on.

![The blue Windows warning](en/2-windows.png)

## 3. Click «Установить» (Install)

The Extension Hub window opens. Click the **MovieList** row to unfold it: that is what the
installer calls Screening. Then click the blue button **«Установить»** (Install) and wait.

![The Install button](en/3-install.png)

**Want another folder?** Choose it before you install. Click **«Выбрать другую папку…»** (Choose
another folder) and pick any place, for example drive D. The installer makes a `MovieList` folder
there and shows its path. Then click **«Установить»**. If you don't mind where Screening is kept,
skip this.

![Choosing your own folder](en/3-folder.png)

## 4. Copy the path and open Chrome

Wait for the heading «Как загрузить расширение в Chrome» (How to load the extension into Chrome).
Until it appears, the files are still downloading. First click **«Скопировать путь»** (Copy the
path), then **«Открыть chrome://extensions»** (Open chrome://extensions).

![Two links in the Extension Hub window](en/4-copy.png)

The page did not open? Type `chrome://extensions` in Chrome's address bar and press Enter.

## 5. Turn on Developer mode

The switch is in the top right corner. It should turn blue.

![The Developer mode switch](en/5-developer.png)

## 6. Click Load unpacked

The button appears in the top left corner.

![The Load unpacked button](en/6-load.png)

## 7. Paste the path

Click the **Folder** line at the bottom of the window and press **Ctrl + V**. The path is pasted.
Click **Select Folder**.

![The folder window](en/7-folder.png)

## 8. Check

A **Screening** card is on the page. It worked!

![The Screening card](en/8-done.png)

## 9. Pin the icon

Click the puzzle piece in the top right corner, then the pin next to Screening. The icon stays in
sight.

![The puzzle piece and the pin](en/9-pin.png)

## 10. Restart Chrome

Close every Chrome window and open Chrome again. Click the Screening icon and sign in or create an
account.

Done! Screening updates itself, there is nothing more to download.

---

## If something went wrong

| What happened | What to do |
|---|---|
| Chrome does not let you download the file | Open the downloads list (Ctrl + J) and choose to keep the file. |
| There is no Load unpacked button | Turn on Developer mode, step 5. |
| Chrome says “Manifest file is missing or unreadable” | The wrong folder was chosen. Click Cancel and repeat steps 4, 6 and 7. Don't look for the folder by hand, paste the copied path. |
| The installer says the folder has no `manifest.json` | You clicked «Подключить эту папку…» (Connect this folder), or your installer is old. Download it again (step 1) and click «Установить». |
| The installer says the folder is in OneDrive | Choose another place, for example drive D, or click «Вернуть обычную папку» (Back to the usual folder). |
| Some other text was pasted | Click «Скопировать путь» again and go straight back to step 7. |
| The Extension Hub window was closed | Find Extension Hub in the Start menu. |
| Screening disappeared from Chrome | Don't delete or move the folder the installer showed. Repeat steps 3–7. |

Pictures 1, 2, 7 and 9 are drawn: these windows may look a little different on your computer.
