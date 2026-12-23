# MyOrca

Personal desktop variant of Orca tailored with instant fenced input and selection-driven side questioning while staying isolated from the official installation.

## Language

**Auto-Expanded Code Block**:
A fenced text block opened immediately in the composer upon typing triple backticks at the start of an empty line, presenting a dedicated dark editing area for code or Markdown documents.
_Avoid_: Rich-text card, code attachment

**Fence Upgrade**:
The automatic widening of an **Auto-Expanded Code Block**'s outer backtick delimiters when pasted content contains triple-or-longer backtick runs, preventing inner fences from closing the outer block.

**Pasted Text Chip**:
An inline reference token representing pasted text at or above the 32 KB long-paste threshold, backed by a saved file rather than inline draft text.
_Avoid_: Long paste badge, file attachment

**Empty-Shell Unwrap**:
The automatic removal of an empty **Auto-Expanded Code Block**'s surrounding fence lines when pasting triggers a **Pasted Text Chip**, leaving only the chip.

**Selection Action Bar**:
The floating two-action bar displayed beside selected text in a native chat transcript, offering both quoting into the current chat and **Draft-Seeded Fork** questioning.
_Avoid_: Context menu, tooltip

**Side Chat**:
An independent forked conversation tab opened in a split pane beside its source conversation to explore a tangent without polluting the main thread.
_Avoid_: Right Sidebar, drawer panel

**Draft-Seeded Fork**:
Launching a **Side Chat** with a quoted selection pre-filled and focused in its composer as an unsent draft rather than immediately dispatching the first message.
