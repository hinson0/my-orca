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

**Side Chat**:
An independent forked conversation tab opened in a split pane beside its source conversation to explore a tangent without polluting the main thread.
_Avoid_: Right Sidebar, drawer panel

**Draft-Seeded Fork**:
Launching a **Side Chat** with a quoted selection pre-filled and focused in its composer as an unsent draft rather than immediately dispatching the first message.

**Quick New Chat**:
An unstarted real native chat tab opened directly via the default new-chat shortcut without opening the workspace-creation dialog, toggling on repeated presses between the active project (Git project's primary worktree armed with **New Worktree Toggle**, or a folder project without the toggle) and an unattached `Home` conversation while carrying unsent drafts across the toggle and discarding unused temporary tabs.
_Avoid_: Quick Composer, create-worktree modal, scratchpad drawer

**New Worktree Toggle**:
An interactive toggle control beside the workspace identity control in the workspace footer of an unstarted Git project **Quick New Chat**, armed by default so sending the first message creates and switches into a new Git worktree under that project instead of conversing in the primary worktree, and hidden once toggled to `Home` or after the conversation begins.
_Avoid_: Target bar dropdown, create-worktree modal
