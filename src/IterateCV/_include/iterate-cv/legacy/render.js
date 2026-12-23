const base = require('../common/base');
const util = require('../common/util');
const nr = require('../render/native');

console.warn('IterateCV: Module legacy.render is for backwards compatibility only. Please migrate to the new template format.');

function matchLinkNamePrefix(link, prefix) {
    // this is a hack
    return link.display.startsWith(prefix);
}

class LegacyRenderer {

    constructor(template) {
        this.template = template;
    }

    renderBatchByPrefix(
        args = {},
        options = {}
    ) {
        let {
            links = null,
            prefix = null,
            sectionName= null,
            sort= true,
            filterByPrefix= true
        } = args;

        if (prefix != null) {
            if (filterByPrefix) {
                links = links.filter(l => matchLinkNamePrefix(l, prefix));
            }
        }
        // sorted as data blocks, so dates inherited through `use` count
        let blocks = links.map(l => this.template.blockFactory.fromLink(l).toDataBlock());
        if (sort) {
            blocks = blocks.sort((a, b) => util.sortBlockDate(a.meta, b.meta));
        }
        // blocks are already sorted above when asked to
        const section = new base.Section(sectionName, blocks, {...options, sort: false});
        const pageSpec = new base.PageSpec([section]);
        this.template.process(pageSpec, options);
        nr.NativeRenderer.handleOptionsAppendNewline(options);
    }

    renderNewline = nr.NativeRenderer.renderNewline;
}

module.exports = {
    LegacyRenderer: LegacyRenderer
}
