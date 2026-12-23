# Selection Side Chat via Native Split Fork

We implement the **Selection Action Bar**'s "Ask in side chat" action by reusing Orca's native split-pane **Side Chat** fork pipeline in **Draft-Seeded Fork** mode—preferring the selected message as the fork point, falling back to the latest finished reply, and opening a fresh tab per click—instead of building a separate collapsible drawer inside the Right Sidebar. This keeps tangent exploration aligned with Orca's native pane lifecycle and minimizes divergence from upstream.

## Considered Options

- **Dedicated Right Sidebar collapsible chat drawer**: Rejected because it duplicates chat hosting and lifecycle management outside workspace panes and diverges sharply from upstream architecture.
- **Reusing a single existing Side Chat tab on repeated clicks**: Rejected because keeping each follow-up tangent in its own forked tab avoids context pollution across unrelated questions.
