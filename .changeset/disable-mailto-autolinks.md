---
"streamdown": patch
---

Make `disableAutolinkProtocols={["mailto"]}` also unwrap `<mailto:foo@example.com>` autolinks. Before, they still rendered as links, while bare addresses such as `foo@example.com` were already turned back into plain text.
