// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import { captureAnnotationAnchor, resolveAnnotationRange } from './inline-annotation'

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
