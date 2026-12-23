# Inline Chat Annotations

We replace Orca's native raw-quote insertion on Native Chat's "Add to chat" action with Codex-style **Inline Annotations** persisted on the composer draft and anchored by `(messageId, quote, startOffset, endOffset)` rather than live DOM `Range` objects. Because virtualized transcript rows unmount and remount while scrolling and across tab switches, durable text-offset anchoring keeps **Annotation Pins** reliable without breaking other quote consumers such as Bot comment boxes.

## Considered Options

- **Keeping raw `> quote` alongside Inline Annotations**: Rejected because maintaining both behaviors clutters the composer and keeps the workflow the user explicitly asked to replace.
- **Storing ephemeral live DOM `Range` objects in component state**: Rejected because virtualized transcript scrolling, tab switches, and reloads detach DOM nodes and lose pins.
