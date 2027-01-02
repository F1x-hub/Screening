**English** | [Русский](mac.md)

# How to install Screening on a Mac

You need a Mac with an Apple processor (M1 or later), macOS 15 or later and the Chrome browser. The
Apple menu → About This Mac shows the processor and the version. There is [another guide for
Windows](README.en.md).

The Mac version is new. It was checked only on GitHub's computers, and something may go differently on
an ordinary Mac. There is no media player for torrents on a Mac.

## 1. Download Extension Hub

### [⬇ Download ExtensionHub-mac-arm64.zip](https://github.com/F1x-hub/ExtensionHub/releases/latest/download/ExtensionHub-mac-arm64.zip)

This is the program that installs and updates Screening. Double-click the downloaded archive, and
Extension Hub appears next to it. Open it.

## 2. Let it run

macOS will say that it cannot verify the app: it has no paid Apple signature.

1. Click **Done**, not Move to Trash.
2. Open **System Settings** → **Privacy & Security**.
3. Scroll down and click **Open Anyway** next to Extension Hub. Confirm with your password or Touch ID.

## 3. Install the hub

Click **Install the hub** in the Extension Hub window. It copies itself to the Applications folder
inside your home folder and opens from there.

![The Install the hub button](en/mac-3-hub.png)

## 4. Install Screening

Click **Install…** in the **Screening** row, then **Install**. The **Other folder…** button chooses
another place, but not on the Desktop, in Documents or in Downloads: macOS guards those separately.

![Choosing a folder and the Install button](en/mac-4-install.png)

## 5. Copy the path and open Chrome

First click **Copy**, then **Open**.

![The Copy and Open buttons](en/mac-5-copy.png)

## 6. Load Screening into Chrome

1. Turn on **Developer mode** in the top right corner.
2. Click **Load unpacked** in the top left corner.
3. Press **⇧⌘G** (Shift, Command and G together), paste the path (**⌘V**) and press Return.
4. Click **Select**.

A **Screening** card is on the page: it worked. Pin the icon through the puzzle piece in the top right
corner, quit Chrome (**⌘Q**) and open it again.

## If something went wrong

| What happened | What to do |
|---|---|
| There is no Open Anyway button | Open Extension Hub once more, click Done and go straight back to the settings. |
| The hub says it has no access to the browser's folder | Open Chrome at least once, then do what the window says and click Connect. |
| The hub says macOS did not let it update | System Settings → Privacy & Security → App Management: turn on Extension Hub and try again. |
| The window was closed | Find Extension Hub with Spotlight (⌘ and Space). |
| Nothing helps | Copy the report in the hub's settings and [write to us](https://github.com/F1x-hub/Screening/issues). |
