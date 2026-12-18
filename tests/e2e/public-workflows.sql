-- Synthetic local D1 fixtures. The browser test supplies the PDF bytes.
INSERT OR IGNORE INTO publication_collections (id,slug,title_sv,description,access_mode,is_active,created_at)
VALUES ('test_reader','reader-test','Läsprov','Test collection','public',1,1700000000000);
INSERT OR IGNORE INTO publications (id,collection_id,slug,title_sv,description,storage_key,published_at,created_at)
VALUES ('test_pages','test_reader','test-pages','Två sidor','Test issue','publications/test-pages.pdf',1700000000000,1700000000000);
INSERT OR IGNORE INTO publications (id,collection_id,slug,title_sv,redirect_url,published_at,created_at)
VALUES ('test_external','test_reader','test-external','Extern','https://example.org/read',1690000000000,1690000000000);
INSERT OR IGNORE INTO attendance_events (id,slug,title,start_at,allow_non_members,code_secret,created_at)
VALUES ('test_scan','scan-test','Kodtest',unixepoch()*1000,1,'test-meeting',unixepoch()*1000);
INSERT OR IGNORE INTO news_categories (id,slug,name_sv) VALUES ('test_angels','test-angels','Albins Angels');
INSERT OR IGNORE INTO news_posts (id,slug,category_id,title_sv,published_at,created_at,updated_at)
VALUES ('test_badge','test-badge','test_angels','Test badge',1700000000000,1700000000000,1700000000000);

-- Seasonal event previews need open registration and a members-only event.
INSERT OR IGNORE INTO events (id, slug, title_sv, event_date_start, event_date_end, sign_up_enabled, sign_up_members_only, sign_up_max_participants, published_at, created_at, updated_at)
VALUES
  ('test_gala', 'arsfest-27', 'Årsfest', unixepoch()*1000 + 86400000, unixepoch()*1000 + 90000000, 1, 0, 20, unixepoch()*1000 - 1000, unixepoch()*1000, unixepoch()*1000),
  ('test_sitz', 'host-sitz', 'Höstsitz', unixepoch()*1000 + 86400000, unixepoch()*1000 + 90000000, 1, 1, 20, unixepoch()*1000 - 1000, unixepoch()*1000, unixepoch()*1000);
