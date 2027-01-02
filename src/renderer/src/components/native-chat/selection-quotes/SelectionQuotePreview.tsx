import type { Ref } from 'react'

export function SelectionQuotePreview({
  quote,
  measure
}: {
  quote: string
  measure?: Ref<HTMLSpanElement>
}): React.JSX.Element {
  return (
    <span className="inline-flex min-w-0 max-w-full align-top">
      <span aria-hidden className="shrink-0">
        “
      </span>
      <span ref={measure} className="min-w-0 truncate">
        {quote.replace(/[\r\n\u2028\u2029]+/g, ' ')}
      </span>
      <span aria-hidden className="shrink-0">
        ”
      </span>
    </span>
  )
}
