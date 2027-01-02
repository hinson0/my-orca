// @vitest-environment happy-dom
import katex from 'katex'
import { expect, it } from 'vitest'
import { MARKDOWN_MATH_KATEX_SETTINGS } from '#shared/markdown/markdown-math-rules'
import {
  captureAnnotationAnchor,
  indexAnnotationText,
  resolveAnnotationRange
} from './inline-annotation'
import { parseSelectionMessage } from '@/lib/annotations/selection-message'
import { parseInlineAnnotations, withInlineAnnotations } from '@/lib/annotations/inline-annotation'
import {
  SkillRefLimitError,
  structuredAgentSessionSendBody
} from '#shared/agent-session/requests/structured-agent-session-send-mutation'
import { promptSkillRefs } from '../composer/editor/native-chat-prompt-document'
import { annotationSkillMenu, annotationSkillTrigger } from './annotation-skills'

it('only completes available skills and uses the session sigil inside a comment', () => {
  const menu = (before: string, agent: 'claude' | 'codex' | 'omp') => {
    const token = annotationSkillTrigger(before, agent)
    if (!token) {
      return []
    }
    return annotationSkillMenu(token, agent, { status: 'ready', skills: [] }, [
      { kind: 'command', name: 'clear' },
      { kind: 'skill', name: 'report', mcp: true },
      { kind: 'skill', name: 'review', path: '/review/SKILL.md' }
    ])?.items.map((item) => item.token)
  }
  expect(menu('请用/', 'codex')).toEqual(['$review'])
  expect(menu('use $rev', 'codex')).toEqual(['$review'])
  expect(menu('/', 'claude')).toEqual(['/review'])
  expect(menu('$', 'claude')).toEqual([])
  expect(menu('@', 'codex')).toEqual([])
  expect(
    annotationSkillMenu('/', 'omp', { status: 'ready', skills: [] }, [
      { kind: 'command', name: 'skill:review' }
    ])?.items.map((item) => item.token)
  ).toEqual(['/skill:review'])
})

it('recognizes an unclassified session entry only when an installed skill matches it', () => {
  const menu = annotationSkillMenu(
    '/',
    'claude',
    {
      status: 'ready',
      skills: [
        {
          id: 'review',
          name: 'review',
          description: null,
          providers: ['claude'],
          sourceKind: 'repo',
          sourceLabel: 'repo',
          rootPath: '/skills',
          directoryPath: '/skills/review',
          skillFilePath: '/skills/review/SKILL.md',
          installed: true,
          updatedAt: null
        }
      ]
    },
    [
      { kind: 'command', name: 'review', kindUnspecified: true },
      { kind: 'command', name: 'clear', kindUnspecified: true }
    ]
  )
  expect(menu?.items.map((item) => item.token)).toEqual(['/review'])
})

function renderMathSpan(source: string, displayMode: boolean): string {
  const html = katex.renderToString(source, { ...MARKDOWN_MATH_KATEX_SETTINGS, displayMode })
  const escaped = source.replace(/"/g, '&quot;')
  return displayMode
    ? `<span data-math-source="${escaped}" data-math-display="" class="block"><span class="inline-block w-max min-w-full">${html}</span></span>`
    : `<span data-math-source="${escaped}">${html}</span>`
}

function requireText(node: Node | null | undefined): Text {
  if (!(node instanceof Text)) {
    throw new Error('Expected a Text node')
  }
  return node
}

function visibleTextNodesIn(container: Element): Text[] {
  const nodes: Text[] = []
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text && node.data.replace(/[\u200b\ufeff]+/g, '').trim().length > 0) {
      nodes.push(node)
    }
  }
  return nodes
}

it('anchors the second matching passage across markup without counting pins or exposed credentials', () => {
  const root = document.createElement('article')
  root.innerHTML =
    'a🙂b<button>1</button><i data-native-chat-secret>secret</i><b>a🙂</b><code>bc</code>'
  const range = document.createRange()
  range.setStart(root, 3)
  range.setEnd(root.lastChild!.firstChild!, 1)
  const anchor = captureAnnotationAnchor(root, 'msg', range)
  expect(anchor).toEqual({ messageId: 'msg', startOffset: 4, endOffset: 8, quote: 'a🙂b' })
  root.innerHTML = '<p>a🙂b</p>a<em>🙂b</em>'
  expect(resolveAnnotationRange(root, 'msg', anchor!)?.startContainer).toBe(root.childNodes[1])
  expect(resolveAnnotationRange(root, 'other', anchor!)).toBeNull()
  root.textContent = 'prefix a🙂b'
  expect(resolveAnnotationRange(root, 'msg', anchor!)?.startOffset).toBe(7)
  root.textContent = 'prefix a🙂b a🙂b'
  expect(resolveAnnotationRange(root, 'msg', anchor!)).toBeNull()
  root.textContent = 'rewound'
  expect(resolveAnnotationRange(root, 'msg', anchor!)).toBeNull()
})

it('keeps visible line and cell boundaries while anchoring across hidden markup', ({
  onTestFinished
}) => {
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML =
    '<p>one<br>two<span style="display:none">private</span></p><p>three</p><table><tbody><tr><td>foo</td><td>bar</td></tr></tbody></table>'
  const range = document.createRange()
  range.selectNodeContents(root)
  const anchor = captureAnnotationAnchor(root, 'm', range)!
  expect(anchor.quote).toBe('one\ntwo\n\nthree\n\nfoo\tbar')
  const [stored] = parseInlineAnnotations([{ ...anchor, id: 'x', comment: 'check' }])
  expect(resolveAnnotationRange(root, 'm', stored)?.endContainer).toBe(
    root.querySelector('td:last-child')?.firstChild
  )
})

it('matches and limits picked files across the prompt and all submitted annotations together', () => {
  const annotation = (name: string) => ({
    id: name,
    messageId: 'm',
    quote: 'A',
    startOffset: 0,
    endOffset: 1,
    comment: `$${name}`,
    skills: [{ offset: 0, token: `$${name}`, path: `/${name}`, filePath: '/open/SKILL.md' }]
  })
  const document = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'nativeChatSkill', attrs: { token: '$main', path: '/main' } }]
      }
    ]
  }
  const annotations = [annotation('main'), annotation('review'), annotation('review')]
  const text = withInlineAnnotations('$main', annotations)
  expect(
    structuredAgentSessionSendBody(text, [], promptSkillRefs(document, annotations)).skills
  ).toEqual([
    { name: 'main', path: '/main' },
    { name: 'review', path: '/review' }
  ])
  const onlyNotes = [
    annotation('review'),
    { ...annotation('deleted'), quote: '$deleted', endOffset: 8, comment: 'plain' }
  ]
  expect(
    structuredAgentSessionSendBody(
      withInlineAnnotations('', onlyNotes),
      [],
      promptSkillRefs(undefined, onlyNotes)
    ).skills
  ).toEqual([{ name: 'review', path: '/review' }])
  const picks = Array.from({ length: 16 }, (_, i) => annotation(`skill${i}`))
  expect(() =>
    structuredAgentSessionSendBody(
      withInlineAnnotations('$main', picks),
      [],
      promptSkillRefs(document, picks)
    )
  ).toThrow(SkillRefLimitError)
})

it('never lets a line break put quoted text in the comment', () => {
  const quote = 'one\rtwo\r\nthree\u2028four\u2029five'
  expect(withInlineAnnotations('body', [{ quote, comment: 'check' }])).toBe(
    '::: Inline annotation 1\n> one\n> two\n> three\n> four\n> five\n\ncheck\n\n::: Additional message\nbody'
  )
})

it('round-trips nested quotes, fences, blank lines and sections that look like the wire format', () => {
  const annotations = [
    {
      quote: '  indented\n\n- list\n> inner\n```ts\n  f()\n```',
      comment: '**why?**\n\n::: Inline annotation 2\n> example\n\nstill my comment'
    },
    { quote: 'second', comment: '> quoted reply\n\n1. Keep\n2. Change' }
  ]
  const text = '  body\n\n:::: Additional message\n\nmore'
  const message = withInlineAnnotations(text, annotations)
  expect(parseSelectionMessage(message)).toEqual({ kind: 'annotations', annotations, text })
  expect(parseSelectionMessage(message.replaceAll('\n', '\r\n'))).toEqual({
    kind: 'annotations',
    annotations,
    text
  })
  expect(
    parseSelectionMessage(withInlineAnnotations('why?', annotations, 'side\n\n> selection'))
  ).toEqual({
    kind: 'side-question',
    annotations,
    selectionQuote: 'side\n\n> selection',
    text: 'why?'
  })
  const sideWithMarker = withInlineAnnotations('why?\n\n::: Side question', [], 'quoted')
  expect(parseSelectionMessage(sideWithMarker)).toEqual({
    kind: 'side-question',
    annotations: [],
    selectionQuote: 'quoted',
    text: 'why?\n\n::: Side question'
  })
  expect(withInlineAnnotations('', [], 'quoted')).toBe('')
})

it('reads a side question without interpreting its own Markdown as another selection', () => {
  expect(
    parseSelectionMessage('::: Side question\n> one\n>\n> > two\n\n> context\n\nwhy?')
  ).toEqual({
    kind: 'side-question',
    annotations: [],
    selectionQuote: 'one\n\n> two',
    text: '> context\n\nwhy?'
  })
  expect(parseSelectionMessage('::: Inline annotation 1\n> passage\n\nexplain')).toEqual({
    kind: 'annotations',
    annotations: [{ quote: 'passage', comment: 'explain' }],
    text: ''
  })
  // Delivered messages with an image-only body lose `[Image #1]` before reply/meta extraction.
  expect(
    parseSelectionMessage('::: Inline annotation 1\n> passage\n\nexplain\n\n::: Additional message')
  ).toEqual({
    kind: 'annotations',
    annotations: [{ quote: 'passage', comment: 'explain' }],
    text: ''
  })
})

it('recovers only numbered legacy notes with a single newline before the comment', () => {
  expect(parseSelectionMessage('1.\n> A\n> B\nwhy?')).toEqual({
    kind: 'annotations',
    annotations: [{ quote: 'A\nB', comment: 'why?' }],
    text: ''
  })
  expect(
    parseSelectionMessage(
      '1.\r\n> A\r\n>\r\n> B\r\none\r\nline two\r\n\r\n2.\r\n> C\r\ntwo\r\n\r\nmore'
    )
  ).toEqual({
    kind: 'annotations',
    annotations: [
      { quote: 'A\n\nB', comment: 'one\nline two' },
      { quote: 'C', comment: 'two' }
    ],
    text: 'more'
  })
  expect(parseSelectionMessage('> passage\n\nmy words')).toBeNull()
  expect(parseSelectionMessage('1.\n> passage\n\nmy words')).toBeNull()
  expect(parseSelectionMessage('::: Inline annotation 1\n> passage\nno gap')).toBeNull()
  expect(parseSelectionMessage('::: note\n> quote\n\nbody')).toBeNull()
  expect(parseSelectionMessage('::: Additional message\nbody')).toBeNull()
  expect(parseSelectionMessage('::: Side question\n> A\n\n   ')).toBeNull()
  expect(parseSelectionMessage('1.\n> A\n> B')).toBeNull()
  expect(parseSelectionMessage('1.\n> A\nfoo\n\n3.\n> B\nbar')).toBeNull()
})

it('keeps the comment when stored skill spans are stale, overlapping or malformed', () => {
  const pick = { offset: 0, token: '$check', path: '/check', filePath: '/check/SKILL.md' }
  const [restored] = parseInlineAnnotations([
    {
      id: 'a',
      messageId: 'm',
      quote: 'a',
      startOffset: 0,
      endOffset: 1,
      comment: '$check-new $check',
      skills: [
        pick,
        { ...pick, offset: 11, path: 123 },
        { ...pick, offset: 11 },
        { ...pick, offset: 11, path: '/other' }
      ]
    }
  ])
  expect(restored).toMatchObject({
    comment: '$check-new $check',
    skills: [{ ...pick, offset: 11 }]
  })
})

it('filters invalid stored annotations, deduplicates by id (last wins), and trims fields', () => {
  expect(parseInlineAnnotations('not-an-array')).toEqual([])
  expect(
    parseInlineAnnotations([
      null,
      { id: ' ', messageId: 'm', quote: 'a', startOffset: 0, endOffset: 1, comment: 'c' },
      { id: '1', messageId: ' ', quote: 'a', startOffset: 0, endOffset: 1, comment: 'c' },
      { id: '2', messageId: 'm', quote: ' ', startOffset: 0, endOffset: 1, comment: 'c' },
      { id: '3', messageId: 'm', quote: 'a', startOffset: 0, endOffset: 1, comment: '  ' },
      { id: '4', messageId: 'm', quote: 'a', startOffset: -1, endOffset: 0, comment: 'c' },
      { id: '5', messageId: 'm', quote: 'ab', startOffset: 0.5, endOffset: 2.5, comment: 'c' },
      { id: '6', messageId: 'm', quote: 'ab', startOffset: 0, endOffset: 1, comment: 'c' },
      {
        id: 'dup',
        messageId: ' m ',
        quote: 'ab',
        startOffset: 0,
        endOffset: 2,
        comment: ' first '
      },
      {
        id: ' dup ',
        messageId: ' m ',
        quote: 'a\nb',
        anchorText: 'ab',
        startOffset: 0,
        endOffset: 2,
        comment: ' second '
      },
      {
        id: 'blank-anchor',
        messageId: 'm',
        quote: 'formula',
        anchorText: '\n  ',
        startOffset: 0,
        endOffset: 3,
        comment: 'invalid'
      }
    ])
  ).toEqual([
    {
      id: 'dup',
      messageId: 'm',
      quote: 'a\nb',
      anchorText: 'ab',
      startOffset: 0,
      endOffset: 2,
      comment: 'second'
    }
  ])
})

it('anchors and resolves display math selections strictly inside visible katex-html', ({
  onTestFinished
}) => {
  const tex = 'IDF=\\ln\\frac{总记忆条数+1}{包含该词的记忆条数+0.5}'
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML = `<h3>3. 计算 IDF</h3>\n<p>${renderMathSpan(tex, true)}</p>\n<table><tbody><tr><td>Qdrant</td></tr></tbody></table>`

  const katexHtml = root.querySelector('.katex-html')!
  const katexMathml = root.querySelector('.katex-mathml')!
  const index = indexAnnotationText(root)
  expect(index.spans.some((span) => katexHtml.contains(span.node))).toBe(true)
  expect(index.spans.some((span) => katexMathml.contains(span.node))).toBe(false)
  expect(index.spans.some((span) => span.node.parentElement?.closest('.vlist-s') !== null)).toBe(
    false
  )

  const htmlNodes = visibleTextNodesIn(katexHtml)
  // Full formula selection inside .katex-html.
  const fullRange = document.createRange()
  fullRange.setStart(htmlNodes[0], 0)
  fullRange.setEnd(htmlNodes.at(-1)!, htmlNodes.at(-1)!.length)
  const fullAnchor = captureAnnotationAnchor(root, 'm', fullRange)
  expect(fullAnchor?.quote).toBe(tex)
  const resolvedFull = fullAnchor ? resolveAnnotationRange(root, 'm', fullAnchor) : null
  expect(resolvedFull).not.toBeNull()
  expect(katexHtml.contains(resolvedFull!.startContainer)).toBe(true)
  expect(katexHtml.contains(resolvedFull!.endContainer)).toBe(true)

  // Partial slice inside .katex-html still anchors the full visible formula to match quote.
  const partialNode = htmlNodes.find((node) => node.data.includes('总记忆条数'))!
  const partialRange = document.createRange()
  partialRange.setStart(partialNode, 0)
  partialRange.setEnd(partialNode, 3)
  const partialAnchor = captureAnnotationAnchor(root, 'm', partialRange)
  expect(partialAnchor).toEqual(fullAnchor)
})

it('expands partial inline math selections alongside prose to match serialized quote', ({
  onTestFinished
}) => {
  const tex = 'x+1'
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML = `<p>前文 ${renderMathSpan(tex, false)} 后文</p>`

  const p = root.querySelector('p')!
  const katexHtml = root.querySelector('.katex-html')!
  const htmlNodes = visibleTextNodesIn(katexHtml)
  const range = document.createRange()
  range.setStart(p.firstChild!, 0)
  range.setEnd(htmlNodes[0], 1)

  const anchor = captureAnnotationAnchor(root, 'm', range)
  expect(anchor?.quote).toBe('前文 x+1')
  const resolved = anchor ? resolveAnnotationRange(root, 'm', anchor) : null
  expect(resolved).not.toBeNull()
  expect(resolved!.startContainer).toBe(p.firstChild)
  expect(resolved!.endContainer).toBe(htmlNodes.at(-1))
  expect(resolved!.endOffset).toBe(htmlNodes.at(-1)!.length)

  // Starting inside the formula and dragging into trailing prose expands the formula left edge.
  const trailingText = requireText(p.lastChild)
  const fromFormulaRange = document.createRange()
  fromFormulaRange.setStart(htmlNodes.at(-1)!, 0)
  fromFormulaRange.setEnd(trailingText, trailingText.length)
  const fromFormulaAnchor = captureAnnotationAnchor(root, 'm', fromFormulaRange)
  expect(fromFormulaAnchor?.quote).toBe('x+1 后文')
  const resolvedFromFormula = fromFormulaAnchor
    ? resolveAnnotationRange(root, 'm', fromFormulaAnchor)
    : null
  expect(resolvedFromFormula?.startContainer).toBe(htmlNodes[0])
  expect(resolvedFromFormula?.startOffset).toBe(0)
  expect(resolvedFromFormula?.endContainer).toBe(trailingText)
})

it('ignores inter-block newlines and trims zero-overlap mathml endpoints', ({ onTestFinished }) => {
  const tex = 'a+b'
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML = `<h3>标题</h3>\n<p>${renderMathSpan(tex, true)}</p>\n<table><tbody><tr><td>单元格</td></tr></tbody></table>`

  const p = root.querySelector('p')!
  const h3 = root.querySelector('h3')!
  const headingText = requireText(h3.firstChild)
  const newlineBeforeP = requireText(h3.nextSibling)
  const newlineAfterP = requireText(p.nextSibling)
  const cellText = requireText(root.querySelector('td')!.firstChild)
  const katexHtml = root.querySelector('.katex-html')!
  const katexMathml = root.querySelector('.katex-mathml')!
  const htmlNodes = visibleTextNodesIn(katexHtml)

  // Dragging across .katex-html into trailing inter-block "\n" still anchors on .katex-html.
  const trailingRange = document.createRange()
  trailingRange.setStart(htmlNodes[0], 0)
  trailingRange.setEnd(newlineAfterP, newlineAfterP.length)
  const trailingAnchor = captureAnnotationAnchor(root, 'm', trailingRange)
  expect(trailingAnchor?.quote).toBe(tex)
  expect(trailingAnchor?.anchorText).toBeUndefined()
  const resolvedTrailing = trailingAnchor ? resolveAnnotationRange(root, 'm', trailingAnchor) : null
  expect(katexHtml.contains(resolvedTrailing!.startContainer)).toBe(true)

  // Dragging from leading inter-block "\n" (and zero-length neighbor edges) trims cleanly to formula.
  const leadingRange = document.createRange()
  leadingRange.setStart(newlineBeforeP, 0)
  leadingRange.setEnd(htmlNodes.at(-1)!, htmlNodes.at(-1)!.length)
  expect(captureAnnotationAnchor(root, 'm', leadingRange)).toEqual(trailingAnchor)

  const zeroEdgeRange = document.createRange()
  zeroEdgeRange.setStart(headingText, headingText.length)
  zeroEdgeRange.setEnd(cellText, 0)
  expect(captureAnnotationAnchor(root, 'm', zeroEdgeRange)).toEqual(trailingAnchor)

  // Selecting only collapsible inter-block whitespace or hidden .katex-mathml returns null.
  const whitespaceRange = document.createRange()
  whitespaceRange.selectNodeContents(newlineAfterP)
  expect(captureAnnotationAnchor(root, 'm', whitespaceRange)).toBeNull()

  const mathmlOnlyRange = document.createRange()
  mathmlOnlyRange.selectNodeContents(katexMathml)
  expect(captureAnnotationAnchor(root, 'm', mathmlOnlyRange)).toBeNull()

  // Brushing into .katex-mathml with no visible formula overlap trims the formula out.
  const overshootRange = document.createRange()
  overshootRange.setStart(headingText, 0)
  overshootRange.setEnd(katexMathml, 0)
  const overshootAnchor = captureAnnotationAnchor(root, 'm', overshootRange)
  expect(overshootAnchor?.quote).toBe('标题')
  expect(overshootAnchor?.anchorText).toBeUndefined()
  const resolvedOvershoot = overshootAnchor
    ? resolveAnnotationRange(root, 'm', overshootAnchor)
    : null
  expect(resolvedOvershoot?.startContainer).toBe(headingText)
  expect(resolvedOvershoot?.endContainer).toBe(headingText)
})

it('anchors two identical formulas independently in the same message', ({ onTestFinished }) => {
  const tex = 'x^2+1'
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML = `<p>first ${renderMathSpan(tex, false)} middle ${renderMathSpan(tex, false)} end</p>`

  const katexHtmls = [...root.querySelectorAll('.katex-html')]
  expect(katexHtmls).toHaveLength(2)
  const anchors = katexHtmls.map((el) => {
    const nodes = visibleTextNodesIn(el)
    const range = document.createRange()
    range.setStart(nodes[0], 0)
    range.setEnd(nodes.at(-1)!, nodes.at(-1)!.length)
    return captureAnnotationAnchor(root, 'm', range)!
  })

  expect(anchors[0].quote).toBe(tex)
  expect(anchors[1].quote).toBe(tex)
  expect(anchors[1].startOffset).toBeGreaterThan(anchors[0].endOffset)
  const firstResolved = resolveAnnotationRange(root, 'm', anchors[0])!
  const secondResolved = resolveAnnotationRange(root, 'm', anchors[1])!
  expect(katexHtmls[0].contains(firstResolved.startContainer)).toBe(true)
  expect(katexHtmls[1].contains(secondResolved.startContainer)).toBe(true)
})

it('keeps non-formula aria-hidden elements ignored and preserves inline spaces', ({
  onTestFinished
}) => {
  const root = document.createElement('article')
  document.body.append(root)
  onTestFinished(() => root.remove())
  root.innerHTML = `<p><b>foo</b> <i>bar</i><span aria-hidden="true">·</span><span aria-hidden="true">${renderMathSpan('y', false)}</span></p>`

  const index = indexAnnotationText(root)
  expect(index.text).toBe('foo bar')
  expect(index.spans.some((span) => span.node.data === '·')).toBe(false)
})
