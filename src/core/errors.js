// Errors carry a "kind" so the UI can say what actually happened and offer the right next step.
// kinds: offline | unpublished | signedout | expired | download | other
function tag(e, kind, message) {
  const err = new Error(message || e?.message || String(e));
  err.kind = kind;
  err.detail = e?.stack || e?.message || String(e);
  return err;
}

function isNetwork(e) {
  const s = `${e?.message || ''} ${e?.cause?.code || ''} ${e?.code || ''}`;
  return /fetch failed|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|network|socket hang up/i.test(s);
}

module.exports = { tag, isNetwork };
