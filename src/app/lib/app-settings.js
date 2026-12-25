// The settings from config.yaml that change how the app looks: written into
// app.html's head, as CSS custom properties and the UI theme, before it loads.
import { DEFAULTS } from './config.js';

function writerProperties(colours) {
    return [
        `--writer-ink: ${colours.color ?? 'var(--ink)'};`,
        `--writer-bg: ${colours.background ?? 'var(--panel)'};`,
    ].join(' ');
}

export function settingsHead(config) {
    const writer = config.writer ?? DEFAULTS.writer;
    const theme = config.ui?.theme ?? DEFAULTS.ui.theme;
    const root = [
        `--writer-font-family: ${writer.fontFamily};`,
        `--writer-font-size: ${writer.fontSize}px;`,
        `--writer-indent: ${writer.indentSize};`,
        writerProperties(writer.light),
    ].join(' ');
    return `<style>:root { ${root} } :root.dark { ${writerProperties(writer.dark)} }</style>\n`
        + `<script>document.documentElement.dataset.theme = ${JSON.stringify(theme)};</script>`;
}

/** app.html with the settings in place of its `<!-- settings -->` marker. */
export function appHtmlWithSettings(html, config) {
    return html.replace('<!-- settings -->', () => settingsHead(config));
}
