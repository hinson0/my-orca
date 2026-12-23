# Pure-Text Fenced Composer Box

We build the **Auto-Expanded Code Block** on top of Orca's existing plain-text composer schema and visual decoration layer—adding instant fence pairing, **Fence Upgrade**, frame retention past 200 lines, and **Empty-Shell Unwrap**—rather than introducing a new structured rich-text code block node. This keeps draft persistence, clipboard serialization, and future upstream rebases cleanly compatible.

## Considered Options

- **Dedicated structured rich-text code card node**: Rejected because it requires invasive changes across the composer schema, draft storage, copy/paste serialization, and upstream merge surface.
- **Plain auto-close without Fence Upgrade**: Rejected because pasting Markdown documents containing internal triple-backtick code blocks immediately breaks and truncates the outer block.
