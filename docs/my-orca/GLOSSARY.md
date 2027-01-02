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
The floating two-action bar displayed beside selected text in a native chat transcript, offering both creating an **Inline Annotation** and **Draft-Seeded Fork** questioning.
_Avoid_: Context menu, tooltip

**Inline Annotation**:
A comment attached to a specific quoted span within a native chat assistant reply, anchored by message identity and text offsets so it survives transcript virtualization and draft persistence until sent or deleted.
_Avoid_: Raw quote, reply strip

**Annotation Pin**:
The numbered blue badge (`1`, `2`, `3`...) anchored beside a highlighted span in the transcript for an **Inline Annotation**, clickable to edit or delete it.
_Avoid_: Marker, dot

**Annotation Bubble**:
The inline floating popover anchored above a highlighted span used to enter a required comment when creating an **Inline Annotation**, or to edit/delete an existing one.
_Avoid_: Modal, toast

**Annotation Card**:
A compact card shown in the horizontal strip at the top of the composer for each pending **Inline Annotation**, displaying its comment and quoted excerpt and opening its **Annotation Bubble** when clicked.
_Avoid_: Attachment chip, reply bar

**Selection Quote Card**:
A compact removable quote strip shown at the top of a **Side Chat** composer above its text box for a selected transcript passage; once sent, both **Inline Annotations** and **Side Chat** selections render inside the user message bubble with the user's own words above and the muted, expandable quoted excerpt below.
_Avoid_: Raw quote, blockquote

**Side Chat**:
An independent forked conversation tab opened in a split pane beside its source conversation to explore a tangent without polluting the main thread.
_Avoid_: Right Sidebar, drawer panel

**Draft-Seeded Fork**:
Launching a **Side Chat** with the selected passage attached as a removable **Selection Quote Card** at the top of an empty focused composer rather than pre-filling raw quote text or immediately dispatching the first message.
