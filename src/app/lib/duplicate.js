// Duplicates a record: the same file, under a new id, with only `title`
// changed so the copy can be told apart.
import { replaceTopLevelKey } from './port.js';
import { dumpYaml, nameOf } from './record.js';
import { typeOfNew } from './resolve.js';

export async function duplicateRecord(store, record, { title } = {}) {
    const newTitle = title ?? `${nameOf(record)} (copy)`;
    // Everything else stays as written, including key order and the body.
    // A record without a title gets one at the top, where it is read first.
    const yaml = record.data?.title === undefined
        ? dumpYaml({ title: newTitle }) + record.yaml
        : replaceTopLevelKey(record.yaml, 'title', newTitle);
    return store.create(record.collection, { yaml, body: record.body }, {
        idHint: newTitle,
        fallback: typeOfNew(store, record.collection, record.data),
    });
}
