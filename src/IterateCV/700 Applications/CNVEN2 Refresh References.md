---
TargetFile: "[[YMLEN2 Ported]]"
---

```dataviewjs
const scriptsDir = app.vault.adapter.basePath + '/_include/iterate-cv';
const main = require(scriptsDir + '/main.js');
let mgr = main.init(dv);

await mgr.renderReferencesRefresh(mgr.fm.TargetFile);

```
