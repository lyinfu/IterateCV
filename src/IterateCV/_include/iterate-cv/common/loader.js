const base = require('./base');
const yaml = require('./yaml');

async function loadPageSpec(rawLink, blockFactory) {
    const {text} = await yaml.loadPage(rawLink);
    if (yaml.isYamlCV(text)) {
        return yaml.YamlPageSpec.fromRawLink(rawLink, blockFactory);
    }
    return base.MdPageSpec.fromRawLink(rawLink, blockFactory);
}

module.exports = {
    loadPageSpec,
}
