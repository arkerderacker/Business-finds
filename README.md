# SG Leads Map

A free map of Singapore businesses with **no website listed**, for finding web-design clients.
Click a pin or a list item for address, phone, hours, Street View and more, and track each lead
(New / Contacted / Interested / Not interested / Won). Data © OpenStreetMap contributors.

## Setup (all on the GitHub website, works on iPad)
1. Make a **public** repo. Upload these files (all at the top level): `index.html`, `style.css`, `app.js`,
   `leadlib.js`, `businesses.json`, `fetch-data.mjs`, `README.md`.
2. Add file → Create new file → name it `.github/workflows/refresh-data.yml` → paste in the contents of
   `refresh-data.yml` → commit. (The slashes in the name make the folders.)
3. Settings → Actions → General → Workflow permissions → **Read and write** → Save.
4. Actions tab → **Refresh business data** → Run workflow. Wait a few minutes; it saves the real data.
5. Settings → Pages → Deploy from a branch → `main` / `/ (root)` → Save.

It then re-downloads the data every Monday morning by itself.

## Notes
- Statuses and notes live in each person's browser. Use **Team sync** to export/import between teammates.
- Always use the "search Google" link on a lead to confirm they really have no website before pitching.
- Photos are rarely available in OpenStreetMap; use the Street View button.
- Check numbers against the Do Not Call Registry (dnc.gov.sg) before calling or texting.
- To change which business types are included, edit `buildOverpassQuery()` in `leadlib.js`.
