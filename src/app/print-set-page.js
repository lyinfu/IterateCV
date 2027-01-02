// Runs in a print set (/print-set, see lib/print-set.js): lays out each page's sheets one after another, each in
// a frame of its own (/render/:page?pages&sheet=N, see paged-preview.js), sized from what the frame reports.
// Once every sheet is there, it opens the print dialog when given `print`, and in a frame tells the page around it
// {printSet: {sheets, members: [{id, sheets, width, height, failed}]}}.
// A classic script, as a sandboxed page cannot load modules.

(() => {
    const members = JSON.parse(document.getElementById('print-set-members').textContent)
        .map(member => ({ ...member, sheets: 0, width: 0, height: 0, failed: false }));
    const status = document.getElementById('print-set-status');
    const host = document.getElementById('print-set-sheets');
    const IN_FRAME = window.parent !== window;
    const PRINT_WHEN_LAID_OUT = !IN_FRAME && new URLSearchParams(location.search).has('print');
    const agent = navigator.userAgent;
    const SAFARI = /Safari\//.test(agent) && !/Chrome|Chromium|CriOS|Edg|Firefox|FxiOS/.test(agent);
    // Safari prints within a margin of its own, where a sheet as tall as the paper runs onto the next one.
    const TRIM_MM = SAFARI ? 7 : 0.5;
    // A frame that has loaded but says nothing for this long could not be laid out.
    const SILENT_MS = 20000;

    const memberBoxes = members.map(member => {
        const box = document.createElement('section');
        box.className = 'print-set-member';
        box.dataset.page = member.id;
        host.append(box);
        return box;
    });
    const queue = members.map((member, index) => ({ index, sheet: 1 }));
    let current = null;

    const totalSheets = () => members.reduce((sum, member) => sum + (member.failed ? 1 : member.sheets), 0);

    function sizeNotes() {
        const [first] = members.filter(member => member.width);
        const differs = member => member.width && (Math.abs(member.width - first.width) > 0.5 || Math.abs(member.height - first.height) > 0.5);
        return members.filter(differs).map(member =>
            `“${member.title}” is ${member.width} × ${member.height} mm; it prints on the first page's ${first.width} × ${first.height} mm.`);
    }

    function setPaper({ width, height }) {
        const style = document.createElement('style');
        style.textContent = `@page { size: ${width}mm ${height}mm; margin: 0; }`;
        document.head.append(style);
    }

    function finish() {
        const failed = members.filter(member => member.failed).map(member => `“${member.title}” could not be laid out.`);
        const count = n => `${n} ${n === 1 ? 'page' : 'pages'}`;
        status.textContent = [`${count(members.length)} · ${totalSheets()} ${totalSheets() === 1 ? 'sheet' : 'sheets'}`, ...sizeNotes(), ...failed].join(' ');
        document.documentElement.dataset.printSetReady = '';
        if (IN_FRAME) {
            parent.postMessage({
                printSet: {
                    sheets: totalSheets(),
                    members: members.map(({ id, sheets, width, height, failed }) => ({ id, sheets, width, height, failed })),
                },
            }, '*');
        }
        if (PRINT_WHEN_LAID_OUT) {
            window.print();
        }
    }

    function next() {
        current = queue.shift() ?? null;
        if (!current) {
            finish();
            return;
        }
        const member = members[current.index];
        status.textContent = `Laying out “${member.title}”, sheet ${current.sheet}…`;
        const frame = document.createElement('iframe');
        frame.className = 'print-set-sheet';
        frame.title = `${member.title}, sheet ${current.sheet}`;
        frame.src = `/render/${encodeURIComponent(member.id)}?pages&sheet=${current.sheet}`;
        if (member.width) {
            sizeFrame(frame, member);
        }
        let silence = null;
        frame.addEventListener('load', () => {
            silence = setTimeout(() => reported(frame, null), SILENT_MS);
        }, { once: true });
        current.frame = frame;
        current.clearSilence = () => clearTimeout(silence);
        memberBoxes[current.index].append(frame);
    }

    function sizeFrame(frame, { width, height }) {
        frame.style.width = `${width}mm`;
        frame.style.height = `${height - TRIM_MM}mm`;
    }

    function reported(frame, report) {
        if (!current || current.frame !== frame) {
            return;
        }
        current.clearSilence();
        const member = members[current.index];
        if (!report) {
            member.failed = true;
        } else if (current.sheet === 1) {
            Object.assign(member, { sheets: report.sheets, width: report.width, height: report.height });
            if (members.filter(m => m.width).length === 1) {
                setPaper(member);
            }
            sizeFrame(frame, member);
            const later = Array.from({ length: Math.max(0, report.sheets - 1) }, (_, i) => ({ index: current.index, sheet: i + 2 }));
            queue.unshift(...later);
        }
        next();
    }

    window.addEventListener('message', ({ source, data }) => {
        if (current && source === current.frame.contentWindow && typeof data?.sheet === 'number') {
            reported(current.frame, data);
        }
    });

    document.getElementById('print-set-safari').hidden = !SAFARI;
    next();
})();
