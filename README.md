# ramiroangeli-web

Personal website of Ramiro Angeli — operations, systems and applied AI.

Static site: `public/index.html` (HTML, CSS and vanilla JS, no build step) plus images.
Bilingual (ES/EN), scroll-driven animations, interactive Company Brain canvas.

## Deploy
Hosted on Netlify. No build command; publish directory is `public/` (see `netlify.toml`).
Functions live in `netlify/functions/` (outside `public/` so their source is never served).

## Edit
Open `public/index.html`. Text in both languages lives side by side in `<span class="es">` / `<span class="en">`.

## Questionnaire
`public/cuestionario/index.html`: seven questions that lead to the free Review. The result shows without asking for contact
details. The optional form (`revision`) uses Netlify Forms, so form detection must be enabled in Netlify before deploying it.
`?lang=en` or `?lang=es` opens it in that language.

## Analytics (own, cookieless)
- The last `<script>` in `index.html` sends one snapshot per visit to `/api/collect`
  (`netlify/functions/collect.mts`), stored in Netlify Blobs (store `analytics`, key `s/<day>/<visit id>`).
- What is recorded: referrer / `utm_*`, country and city (from Netlify geo), device, OS, browser,
  language, time with the tab visible, scroll depth, sections reached in order and time in each,
  the last section seen, and clicks (menu, language, Brain, outbound links such as LinkedIn).
- No cookies and no IP stored. Unique visitors are a daily-salted hash of IP + user agent.
- Dashboard: `/stats` (private). Set the `STATS_KEY` environment variable in Netlify
  (scope: Functions) and enter it on the page. `STATS_SALT` is optional.
- Exclude your own visits: open `/?notrack` once on each device (`/?track` undoes it).
  Opening `/stats` does it automatically in that browser.
- Track a shared link: add `?utm_source=linkedin&utm_campaign=name` (or `?ref=cv`).
