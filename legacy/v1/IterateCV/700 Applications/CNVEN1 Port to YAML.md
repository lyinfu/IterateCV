---
SourceFile: "[[RSMEN1 Default]]"
TargetFile: 700 Applications/YMLEN2 Ported.md
Expand: false
References: true
HiddenMeta:
HiddenTypes:
---

```dataviewjs
const scriptsDir = app.vault.adapter.basePath + '/_include/iterate-cv';
const main = require(scriptsDir + '/main.js');
let mgr = main.init(dv);

await mgr.renderYamlExport(mgr.fm.SourceFile, mgr.fm.TargetFile, {'expand': mgr.fm.Expand, 'references': mgr.fm.References, 'hiddenMeta': mgr.fm.HiddenMeta, 'hiddenTypes': mgr.fm.HiddenTypes});

```
