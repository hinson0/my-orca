// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import {
  captureAnnotationAnchor,
  resolveAnnotationRange,
  parseInlineAnnotations,
  withInlineAnnotations
} from './inline-annotation'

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

it('never lets a line break put quoted text in the comment', () => {
  const quote = 'one\rtwo\r\nthree\u2028four\u2029five'
  expect(
    withInlineAnnotations('body', [
      { quote, messageId: 'm', id: 'x', startOffset: 0, endOffset: quote.length, comment: 'check' }
    ])
  ).toBe('1.\n> one\n> two\n> three\n> four\n> five\ncheck\n\nbody')
})
