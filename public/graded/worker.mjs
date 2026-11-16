import { openRelease } from './release.mjs';

let graph;
self.onmessage = async ({ data }) => {
  const { sequence, op, args, files } = data;
  try {
    if (op === 'open') {
      const byPath = new Map(
        files.map((file) => [
          file.webkitRelativePath.split('/').slice(1).join('/'),
          file,
        ]),
      );
      const get = (path) => {
        const file = byPath.get(path);
        if (!file) throw new Error('Missing graph file: ' + path);
        return file;
      };
      graph = await openRelease({
        text: (path) => get(path).text(),
        range: (path, start, length) =>
          get(path)
            .slice(start, start + length)
            .text(),
      });
    }
    if (!graph) throw new Error('Open a graph folder first.');
    self.postMessage({
      sequence,
      result: await graph(op === 'open' ? 'catalog' : op, args),
    });
  } catch (error) {
    self.postMessage({
      sequence,
      error: error.message || 'Graph operation failed.',
    });
  }
};
