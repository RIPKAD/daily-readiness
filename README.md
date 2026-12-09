# Daily readiness

Morning check-in for Kaden. He logs resting heart rate, HRV, weight, and a few subjective scores from his phone. The app scores the morning against his own rolling baseline and suggests whether the day should stay easy, stay on plan, or grow a little. The priority is aerobic work below LT1, with the week’s kilojoules protected.

The site is a static Vite build. Asset URLs are relative, so it can be hosted on GitHub Pages at a project path such as `/daily-readiness/`.

## Run it locally

```bash
npm install
npm test
npm run dev
```

Open the URL Vite prints (port 45931). `npm run build` writes the static site to `dist/`. `npm run preview` serves that folder.

## Where the API key lives

Settings → API key. The key is stored only in this browser, under the localStorage entry `dr.intervalsApiKey`. It is not in the source, not in the JSON backup, and not sent anywhere except `intervals.icu`.

The app calls `https://intervals.icu/api/v1/athlete/0/` with HTTP Basic auth. The username is the literal `API_KEY` and the password is the key from intervals.icu → Settings → Developer Settings. Paste the key only. Using athlete id `0` means “the athlete who owns this key.”

A direct check against the API showed that `/api/v1/` allows browser calls. The response included `Access-Control-Allow-Origin` set to the page’s origin, and the preflight allowed `GET` and `PUT` with `Authorization` and `Content-Type`. If a later call fails, the check-in is still saved on the phone.

What gets written with `PUT wellness/{date}`:

- `restingHR`
- `hrv` (rMSSD)
- `hrvSDNN`
- `weight`, converted from pounds with `1 kg = 2.20462 lb`

Sleep quality, soreness, fatigue, stress, mood, and overall feeling are **not** written. intervals.icu uses different scales (sleep and mood are 1–4 with 1 best; soreness, fatigue, and stress are 0–4). Kaden’s scales do not map onto those, so copying the numbers would mean the wrong thing. Those answers stay in the local log.

Workout quality is stored on the phone and can be linked to an activity id and name. It is not written onto the activity, because 1 / 3 / 5 / 7 / 9 is not an intervals.icu field.

CTL, ATL, and sleep hours can be read and shown. They are not part of the score, and they are not written back.

## HRV4Training CSV

There is no Dropbox API. Export the CSV from HRV4Training, then on Today or Settings use **Choose CSV**. On a phone, the Files app can open the Dropbox copy.

The parser looks for a date column (`date`, `local`, `timestamp`, and similar) and for rMSSD and SDNN under messy headers (`rMSSD`, `rMSSD (ms)`, `rMSSD_lying`, `HRV`, `SDNN`, `hrvSDNN`). `lnRMSSD` is ignored because it is a different number. `0` is treated as missing. You get a preview, and nothing is saved until you confirm. Saving updates the local log only. It does not upload the rows to intervals.icu.

Android exports have used `YYYY-DD-MM`. If any date has a middle number above 12, the file is read that way and the preview says so. If every date is valid either way, it is read as `YYYY-MM-DD` and a warning is shown.

## Score

Scored metrics: resting HR, sleep quality, soreness, fatigue, stress, mood, overall feeling.

For each metric with at least 7 values in the previous window (default 42 days, not including the morning being scored):

1. z-score against that personal baseline, using the sample standard deviation.
2. Flip the sign when lower is better: resting HR, soreness, fatigue, stress.
3. Multiply by the weight. Overall feeling starts as the heaviest. HRV (rMSSD and SDNN) is not scored; see the HRV indicator below. Weights are divided by their sum, so removing a metric leaves the 0–100 scale unchanged.
4. Take the weighted mean of those z-scores.
5. `score = clamp(50 + 15 × weighted mean z, 0, 100)`.

**Sick / symptoms.** Each morning has an optional Sick / symptoms toggle and an optional short symptoms note. Older entries with no flag count as not sick. A sick morning still shows its own score, with a Sick marker on Today and in History. Sick mornings are left out of the baselines other days are scored against, out of the paired days for Suggest weights, and out of the 60-day HRV and resting-HR baselines of the long-term HRV indicator. They stay in the 7-day HRV signal, so illness still shows as a drop.

Green is 65 and up, amber is 40–64.9, red is below 40. The bars under the score are each metric’s signed points. They add up to `score − 50` before the clamp.

**Suggest weights** needs about 40 days that have both a check-in and a main workout for that same date. The main workout is the one marked Main. Otherwise it is the session with the most kilojoules, then the longest moving time, then the most recently updated log. The correlation uses that session’s quality only. Nothing is applied until you press the button.

## Backup

Settings can download JSON (check-ins, workouts, benchmarks, score settings) and CSV. Import merges by date or id. The API key is never included. A second copy of the log is kept in localStorage (`dr.backup.v1`) as well as IndexedDB, so a failed intervals write does not drop the morning.

Weight in the form and in exports is pounds.

## Deploy to GitHub Pages

The expected URL is [https://ripkad.github.io/daily-readiness/](https://ripkad.github.io/daily-readiness/).

1. Push `main`.
2. In the repo, open Settings → Pages → Build and deployment, and choose **GitHub Actions** (not “Deploy from a branch”).
3. The workflow in `.github/workflows/pages.yml` runs the tests, builds `dist/`, and deploys it. The site root is the project path `/daily-readiness/`. Built asset paths are relative (`./assets/...`), so the same `dist/` also works if you open it from a local preview.

Hash routes (`#food`, `#today`, `#strength`, `#workout`, `#history`, `#settings`) avoid needing a server rewrite. Opening the site with no hash lands on Food. The interface is dark gray.

## Strength

Lower and Upper start from the last session of that type, or from an editable template. Warm-up sets stay collapsed. Checking every working set at the prescribed reps for two sessions in a row offers +5 lb. A session stores `duration minutes × 4.5` as estimated kcal. Lifts show on History as `Lift: Lower` or `Lift: Upper` and are not the main workout for the readiness score. See `SPEC.md`.

## Food

Food is a separate log. It is not sent to intervals.icu.

`public/foods.json` is an array of common foods. Each object has a stable `id`, `name`, `serving` (a description such as `1 cup` or `100 g`), and per-serving `kcal`, `protein`, `carbs`, and `fat`. The app loads that file on startup and updates the copy on the phone when the id matches, unless that food was edited on the phone. Foods added in the app stay on the phone. A shared food can be hidden.

Each day has its own kcal and macro targets. They are not copied to the next day. The tally is the sum of servings times the per-serving numbers. P/C/F percentages use 4, 4, and 9 kcal per gram.

## Decisions still open

- Dropdowns use Kaden's scales and store the numbers. Sleep quality is 1 Horrible through 7 Best. Soreness is 1 None through 8 High. Fatigue is 0 None through 5 Very High. Stress is 1 None through 7 Extreme. Mood is 1 Worse than normal through 3 Better than normal. Overall feeling is 1 Horrible through 8 Superior. Higher soreness, fatigue, and stress lower the score.
- Benchmark tests are a free-form log (date, name, result, notes). The definitions are still TBD.
- The weekly kJ target is optional and blank until it is set. The week is Monday–Sunday. The total is mechanical work from intervals.icu `icu_joules`, not calories.
- Suggest-weights pairs a morning with the main workout quality for that calendar date. The main workout is the one marked Main, otherwise the most kilojoules, then the longest moving time, then the most recently updated log.
- Deleting a morning removes it from this phone only. It does not clear the intervals.icu wellness record.

## Long-term HRV indicator

Not part of the score. rMSSD is still entered each morning (SDNN stays optional and unused); `src/hrv-trend.ts` reads it.

- Everything uses ln(rMSSD). Baseline is the mean of the 60 days ending on the day being read, the normal band is baseline ± 0.5 SD of those 60 days, and the signal is the 7-day mean. Missing days are skipped.
- Needs 14 mornings with rMSSD before it shows a band. Until then History says “Building baseline (n/60 days)”. It then uses whatever exists, up to 60 days.
- **Sustained HRV drop: consider extended rest** shows on Today when the 7-day mean has been below the band for 3 or more logged mornings in a row. It is marked stronger when the 7-day resting HR mean is also above its 60-day mean by at least max(0.5 SD, 2 bpm).
- **Possible overreach** note: 7-day mean above the band while the latest fatigue (last 3 days) is 4 or 5.
- **HRV swinging more than usual** note: the 7-day CV of ln rMSSD is at least 1.5 times its median over the previous 60 days.
- Flags pause when the latest rMSSD is more than 3 days old.
- History has an HRV trend section with the 7-day line against the band. Thresholds are constants at the top of `hrv-trend.ts`.
