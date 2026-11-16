export async function readManifest(reader) {
  const manifest = JSON.parse(await reader.text('manifest.json'));
  if (manifest.bundle_schema_version !== 'semgraph-ui-bundle-1' ||
      manifest.source_schema_version !== 'graded-1' ||
      manifest.offset_unit !== 'unicode_code_point' || manifest.offset_interval !== '[start,end)' ||
      ![manifest.graph_id, manifest.release_id, manifest.created_at].every(value => typeof value === 'string' && value.length)) {
    throw new Error('Select an extracted graded negotiation graph bundle.');
  }
  return manifest;
}
