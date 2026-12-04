function isTongaLangFile(file) {
  return Boolean(file?.fsPath?.toLowerCase().endsWith('.tg'));
}

function buildRunArguments(filePath, additionalArguments = []) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new TypeError('A TongaLang file path is required.');
  }
  if (!Array.isArray(additionalArguments) || additionalArguments.some((value) => typeof value !== 'string')) {
    throw new TypeError('Additional arguments must be an array of strings.');
  }
  return [...additionalArguments, filePath];
}

function missingInterpreterMessage(executablePath) {
  return `TongaLang CLI not found at "${executablePath}". Install the runtime locally, then set tongalang.executablePath to the full command path.`;
}

module.exports = { isTongaLangFile, buildRunArguments, missingInterpreterMessage };
