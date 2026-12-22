---
"streamdown": patch
---

Stop the image download button from saving the server's error page as an image when the request fails, for example when a signed link has expired. The image now opens in a new tab instead, as it already does for CORS errors.
