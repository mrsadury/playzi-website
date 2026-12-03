/*
# PLAYZI Events embed URL setting

1. Summary
   Adds one new site setting: `events_embed_url`. When an administrator sets it,
   the public Events page displays that website inside a full-page frame. The
   address stays hidden from visitors: the page never renders or links the URL,
   it only embeds the content.

2. Changed tables
   - `site_settings`: new nullable text column `events_embed_url`.

3. Security
   - Readable through the existing public site settings access; contains no
     secrets. Writing stays admin-only as before.
*/

ALTER TABLE site_settings ADD COLUMN IF NOT EXISTS events_embed_url text;
