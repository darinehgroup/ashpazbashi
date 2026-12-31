# AshpazBashi (آشپزباشی)

**[راهنمای فارسی](README_FA.md)** · Persian guide

A cooking assistant in Persian: what is at home, what to buy, and what to cook with it. No account and no server; it works offline too.

**[⬇️ Download for Android (APK)](https://github.com/darinehgroup/ashpazbashi/releases/latest)**

<p align="center">
  <img src="docs/screenshots/today.png" width="180" alt="The Today page with a suggested dish">
  <img src="docs/screenshots/recipes.png" width="180" alt="The list of recipes">
  <img src="docs/screenshots/plan.png" width="180" alt="A cooking plan with what has to be bought">
  <img src="docs/screenshots/shopping.png" width="180" alt="The shopping list">
</p>

- **Shopping list and kitchen:** where each item is, how much of it there is, and how long it keeps.
- **164 recipes:** Iranian, Asian, European and international, with filters for taste, time, how long the dish keeps, difficulty and kind of meat. You can add your own.
- **Cooking plans:** give the dishes, the number of people and the hour. The app says what is missing, when it must be bought by, and when to start each step.
- **Cooking mode:** one step at a time, with timers.
- **AI, if you want it:** with your own key.

Everything stays on the device. Each phone therefore has a kitchen of its own, and the shopping list is not shared between phones.

The interface is in Persian only. This guide gives the Persian labels next to their meaning.

## Install

1. Get `ashpazbashi-1.0.0.apk` from the [release page](https://github.com/darinehgroup/ashpazbashi/releases/latest) on your phone.
2. Open the file. If the phone asks, allow installing from this source.

Android 8 or newer is needed.

## Using it without AI

There is nothing to set up. Open the app and start.

<p align="center">
  <img src="docs/screenshots/kitchen.png" width="180" alt="The kitchen, with the place and date of each item">
  <img src="docs/screenshots/recipe.png" width="180" alt="The page of a recipe">
  <img src="docs/screenshots/cooking.png" width="180" alt="Cooking mode, one step on each screen">
  <img src="docs/screenshots/dark.png" width="180" alt="Dark theme">
</p>

1. **Say what you have:** «آشپزخانه» (Kitchen) → «افزودن» (Add). Type a name; the app guesses the place and the expiry date, and you can correct them.
2. **Find a dish:** «امروز» (Today) suggests one, first of all a dish that uses what spoils soon. «غذاها» (Dishes) has search and filters; «همه را داری» (You have it all) shows what needs no shopping.
3. **Plan a meal:** press «برای بعد بچین» (Plan for later) in a recipe, or «برنامه‌ی تازه» (New plan) in «غذاها». Give the day, the hour and the number of people. What is missing goes on the shopping list.
4. **Shop:** in «خرید» (Shopping), tap a row to mark it as bought. It moves to the kitchen.
5. **Cook:** «شروع پخت» (Start cooking) shows the steps one by one, with timers. At the end of a plan press «پخته شد» (Cooked), and the ingredients are taken from your stock.

Something has run out? Press «تمام شد» (Finished) on that item in «آشپزخانه», and it goes on the shopping list. For a recipe of your own, open «غذاها» → «رسپی تازه» (New recipe) and fill in the form.

## Using it with AI

AI makes three things shorter. Working out what is missing and when to start is still done by the app itself.

<p align="center">
  <a href="docs/ai-demo.mp4"><img src="docs/ai-demo.webp" width="300" alt="Screen recording: entering the key, recognising food in a photo, writing a recipe and planning a dinner for five from one description"></a>
</p>

Recorded with `gpt-6-luna`: the key goes in, a photo fills the kitchen, the AI writes a recipe for a drink, and one description becomes a dinner for five, with a meat dish, a vegetarian one, a dessert and that drink. Only the waits for the AI are shortened. [Watch the full film](docs/ai-demo.mp4) (79 seconds, normal speed).

<p align="center">
  <img src="docs/screenshots/ai-settings.png" width="180" alt="Entering the key in the settings">
  <img src="docs/screenshots/ai-photo.png" width="180" alt="Items recognised in a photo">
  <img src="docs/screenshots/ai-wish.png" width="180" alt="Planning a meal with one sentence">
</p>

### Connecting

1. Make an account at [avalai.ir](https://avalai.ir) and buy some credit.
2. Create a key at [ava.al/keys](https://ava.al/keys).
3. In the app, open the settings (the button at the top) → «هوش مصنوعی» (AI), paste the key and press «وصل کن» (Connect). It is tried out right away.

The suggested model is `gpt-6-luna`, which reads both text and photos. For another one choose «مدل دیگر» (Another model) and type its name. Under «بیشتر» (More) you can set a separate model for photos, or the address of another service. That service has to understand the OpenAI Chat Completions format and accept requests from a browser (CORS).

### What it does

| What | Where |
|---|---|
| **Sees what you have in a photo** of a shopping bag, a fridge shelf or a receipt | «آشپزخانه» → «افزودن» |
| **Makes a plan from one sentence**, such as "ghormeh sabzi for 6 people for lunch on Friday" | The cook in the middle of the bottom bar |
| **Writes a recipe** from a description or a text you paste | «غذاها» → «رسپی تازه» |

No answer is stored by itself. You see it first, and can correct it.

### Key and cost

- The cost comes out of your own credit at the service. It is wise to set a limit there.
- The key stays on the device and does not go into the backup file. It is not encrypted: whoever can use your unlocked phone can see it.
- Text and photos go straight from the phone to that service.
- To disconnect, press «قطع کردن و پاک کردن کلید» (Disconnect and delete the key) on the same page.

## Backup

The data is only on the device, and is lost when the app or the data of the browser is deleted. Make a file in the settings under «پشتیبان» (Backup) and keep it somewhere else. The same page brings a file back, for example on a new phone; it then replaces everything in the app.

## Good to know

- **Dates and times are estimates.** The guessed expiry dates and the length of the cooking steps are meant for an ordinary home. Look at food that is close to its date before you eat it, and allow some extra time when you cook a dish for the first time.
- **AI makes mistakes.** Check the amounts and dates that it read from a photo before you store them.
- Cooking straight from a recipe, without a plan, takes nothing from your stock.
- **Pictures of dishes:** a drawn plate is shown as long as there is no photo in `web/src/food`; the guide is in that folder.
- Safari and Firefox have not been tested.

## For developers

This repository is archived: 1.0.0 is the only version, and no updates are planned.

### The web version on your computer

Only Node.js 26 is needed (26.15 or newer within that line):

```sh
npm ci
npm run dev
```

Open the address that it prints in a browser.

To put the web version online, run `npm run build` and place the folder `dist/web` on any host for static files; there is nothing to run. It has to be at the root of a domain with HTTPS, so that it can be installed on a phone and opens offline. If the address changes, the browser does not show the data of the old one; make a backup first.

### Building the Android app

The app is made with Capacitor: it contains the same web pages. It is in the folder `android` and needs Android Studio with an SDK.

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
npm run build:app
(cd android && ./gradlew assembleDebug)
```

The result is in `android/app/build/outputs/apk/debug`. The debug version installs beside the real one.

**Release:** create a signing key once and keep it outside the repository; without it an installed app cannot be updated. Put its path and passwords in `~/.gradle/gradle.properties` as `ASHPAZBASHI_KEYSTORE`, `ASHPAZBASHI_KEYSTORE_PASSWORD`, `ASHPAZBASHI_KEY_ALIAS` and `ASHPAZBASHI_KEY_PASSWORD`. The version comes from `package.json` and has to go up each time. Then run `./gradlew assembleRelease`.

Unlike the web version, the app also reminds you while it is closed: when a timer ends, ten minutes before steps that must start on time, and two hours before the last moment to shop. A browser cannot do this without a server.

### Structure

| Folder | What it is |
|---|---|
| `core` | The rules, without a browser: items, amounts, cooking schedules and the 164 recipes (`core/cookbook`) |
| `web/src/kitchen` | The data of the kitchen, keeping it on the device (IndexedDB), and backups |
| `web/src/ai` | Asking the AI |
| `web/src/screens` and `components` | The pages |
| `android` | The Android shell |

### Tests

```sh
npm test            # types and unit tests
npm run test:e2e    # builds the pages and tests them in a browser
```

The browser tests need an installed Chromium; the default is Helium, and `BROWSER_PATH` changes it. The tests never call a real AI service.

## License

[MIT](LICENSE)
