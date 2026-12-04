import { createHighlighter } from 'shiki';
import tongaLangGrammar from '../../../integrations/vscode/syntaxes/tongalang.tmLanguage.json';

let highlighterPromise: ReturnType<typeof createHighlighter> | undefined;

async function getHighlighter() {
  highlighterPromise ??= createHighlighter({
    themes: ['github-dark'],
    langs: [tongaLangGrammar as never, 'bash', 'text'],
  });
  return highlighterPromise;
}

export async function highlightTongaLangCode(code: string, language: string) {
  const highlighter = await getHighlighter();
  const lang = language === 'tongalang' ? 'TongaLang' : language === 'bash' ? 'bash' : 'text';
  return highlighter.codeToHtml(code, {
    lang: lang as never,
    theme: 'github-dark',
    rootStyle: false,
  });
}
