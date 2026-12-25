-- Synthetic local D1 fixtures for the admin CTF Playwright suite.
-- Admin credentials: username e2e-admin, password e2e-admin-password-123.

INSERT OR REPLACE INTO user (id, name, email, email_verified, username, display_username, is_active, is_superuser, admin_help_seen_at, created_at, updated_at)
VALUES
  ('e2e_admin', 'E2E Admin', 'e2e-admin@example.invalid', 1, 'e2e-admin', 'e2e-admin', 1, 1, unixepoch()*1000, unixepoch()*1000, unixepoch()*1000),
  ('e2e_new_admin', 'E2E New Admin', 'e2e-new-admin@example.invalid', 1, 'e2e-new-admin', 'e2e-new-admin', 1, 1, NULL, unixepoch()*1000, unixepoch()*1000),
  ('e2e_member', 'E2E Member', 'e2e-member@example.invalid', 1, 'e2e-member', 'e2e-member', 1, 0, NULL, unixepoch()*1000, unixepoch()*1000);

INSERT OR REPLACE INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
VALUES
  ('e2e_admin_account', 'e2e_admin', 'credential', 'e2e_admin', 'd6e9ebd6f1e5740143f888a7116f80e9:54ce7073e19b3ecd30367768125fae4572624a521aa2580a1ffe6ef7759932de549d6c69f574e439b22c7acba738992f8db1a7de650885e4deaba65b8a300b08', unixepoch()*1000, unixepoch()*1000),
  ('e2e_new_admin_account', 'e2e_new_admin', 'credential', 'e2e_new_admin', 'd6e9ebd6f1e5740143f888a7116f80e9:54ce7073e19b3ecd30367768125fae4572624a521aa2580a1ffe6ef7759932de549d6c69f574e439b22c7acba738992f8db1a7de650885e4deaba65b8a300b08', unixepoch()*1000, unixepoch()*1000);

INSERT OR REPLACE INTO ctf_events (id, slug, title_sv, content_sv, start_date, end_date, published_at, created_at)
VALUES
  ('e2e_ctf_alpha', 'e2e-ctf-alpha', 'E2E Alpha CTF', '<p>Alpha description</p>', unixepoch()*1000 - 2*86400000, unixepoch()*1000 + 2*86400000, unixepoch()*1000, unixepoch()*1000),
  ('e2e_ctf_beta', 'e2e-ctf-beta', 'E2E Beta CTF', '<p>Beta draft</p>', unixepoch()*1000 + 86400000, unixepoch()*1000 + 2*86400000, NULL, unixepoch()*1000),
  ('e2e_ctf_gamma', 'e2e-ctf-gamma', 'E2E Gamma CTF', '<p>Gamma finished</p>', unixepoch()*1000 - 5*86400000, unixepoch()*1000 - 4*86400000, unixepoch()*1000, unixepoch()*1000);

WITH RECURSIVE seq(i) AS (
  SELECT 1
  UNION ALL
  SELECT i + 1 FROM seq WHERE i < 26
)
INSERT OR REPLACE INTO ctf_events (id, slug, title_sv, content_sv, start_date, end_date, published_at, created_at)
SELECT
  'e2e_ctf_extra_' || printf('%02d', i),
  'e2e-ctf-extra-' || printf('%02d', i),
  'E2E Extra CTF ' || printf('%02d', i),
  '',
  unixepoch()*1000 + i*86400000,
  unixepoch()*1000 + (i+1)*86400000,
  CASE WHEN i % 2 = 0 THEN unixepoch()*1000 ELSE NULL END,
  unixepoch()*1000
FROM seq;

INSERT OR REPLACE INTO ctf_flags (id, ctf_id, slug, title, flag_value, clues, solution, solver_id, solved_at)
VALUES
  ('e2e_flag_one', 'e2e_ctf_alpha', 'flag-one', 'First flag', 'DATE{e2e_one}', '<p>Look at the source.</p>', '<p>Inspect the page.</p>', 'e2e_admin', unixepoch()*1000 - 3600000),
  ('e2e_flag_two', 'e2e_ctf_alpha', 'flag-two', 'Second flag', 'DATE{e2e_two}', '', '', NULL, NULL);

INSERT OR REPLACE INTO ctf_post_mortems (id, ctf_id, overview, published_at)
VALUES
  ('e2e_pm_alpha', 'e2e_ctf_alpha', '<p>Alpha write-up</p>', NULL),
  ('e2e_pm_gamma', 'e2e_ctf_gamma', '<p>Gamma solution</p>', unixepoch()*1000 - 3*86400000);

INSERT OR REPLACE INTO news_categories (id, slug, name_sv, name_en, name_fi)
VALUES
  ('e2e_news_cat', 'e2e-cat', 'E2E Category', 'E2E Category EN', 'E2E Category FI'),
  ('e2e_news_cat_two', 'e2e-cat-two', 'E2E Second', 'E2E Second EN', NULL);

INSERT OR REPLACE INTO news_posts (id, slug, category_id, title_sv, title_en, title_fi, body_sv, body_en, body_fi, title_shine, author_id, published_at, created_at, updated_at)
VALUES
  ('e2e_news_published', 'e2e-news-published', 'e2e_news_cat', 'E2E Published post', 'E2E Published story EN', NULL, '<p>Published body</p>', '<p>English body</p>', NULL, 0, 'e2e_admin', unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 3*86400000, unixepoch()*1000 - 2*86400000),
  ('e2e_news_scheduled', 'e2e-news-scheduled', 'e2e_news_cat', 'E2E Scheduled post', NULL, NULL, '', NULL, NULL, 0, 'e2e_admin', unixepoch()*1000 + 5*86400000, unixepoch()*1000 - 86400000, unixepoch()*1000 - 86400000),
  ('e2e_news_draft', 'e2e-news-draft', NULL, 'E2E Draft post', NULL, NULL, '<p>Draft body</p>', NULL, NULL, 0, 'e2e_admin', NULL, unixepoch()*1000 - 4*86400000, unixepoch()*1000 - 4*86400000);

INSERT OR REPLACE INTO gallery_albums (id, slug, title_sv, title_en, title_fi, year, cover_photo_key, redirect_url, members_only, hide_for_gulis, published_at, created_at)
VALUES
  ('e2e_gallery_album', 'e2e-album', 'E2E Album', 'E2E Album EN', NULL, 2026, 'gallery/2026/e2e-album/photo-b.jpg', NULL, 0, 0, unixepoch()*1000 - 86400000, unixepoch()*1000 - 86400000),
  ('e2e_gallery_draft', 'e2e-draft-album', 'E2E Draft Album', NULL, NULL, 2025, NULL, NULL, 1, 1, NULL, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO gallery_photos (id, album_id, storage_key, caption_sv, caption_en, caption_fi, sort_order, created_at)
VALUES
  ('e2e_photo_1', 'e2e_gallery_album', 'gallery/2026/e2e-album/photo-a.jpg', 'E2E First photo', 'E2E First photo EN', NULL, 0, unixepoch()*1000),
  ('e2e_photo_2', 'e2e_gallery_album', 'gallery/2026/e2e-album/photo-b.jpg', 'E2E Second photo', NULL, NULL, 1, unixepoch()*1000 + 1),
  ('e2e_photo_3', 'e2e_gallery_draft', 'gallery/2025/e2e-draft-album/photo-a.jpg', 'E2E Draft photo', NULL, NULL, 0, unixepoch()*1000 + 2);

DELETE FROM event_invoices;
DELETE FROM event_billing_configurations;

INSERT OR REPLACE INTO events (id, slug, title_sv, content_sv, event_date_start, event_date_end, sign_up_enabled, sign_up_max_participants, published_at, created_at, updated_at)
VALUES
  ('e2e_event_published', 'e2e-event-published', 'E2E Published event', '<p>Event body</p>', unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 86400000, 1, 20, unixepoch()*1000 - 3*86400000, unixepoch()*1000 - 4*86400000, unixepoch()*1000 - 4*86400000),
  ('e2e_event_draft', 'e2e-event-draft', 'E2E Draft event', '', unixepoch()*1000 + 5*86400000, unixepoch()*1000 + 6*86400000, 0, 0, NULL, unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 2*86400000),
  ('e2e_event_scheduled', 'e2e-event-scheduled', 'E2E Scheduled event', '', unixepoch()*1000 + 10*86400000, unixepoch()*1000 + 11*86400000, 1, 10, unixepoch()*1000 + 2*86400000, unixepoch()*1000 - 86400000, unixepoch()*1000 - 86400000);

INSERT OR REPLACE INTO static_pages (id, slug, title_sv, title_en, title_fi, body_sv, body_en, body_fi, members_only, published, background_image_key, updated_at)
VALUES
  ('e2e_page_published', 'e2e-page-published', 'E2E Published page', 'E2E Published page EN', NULL, '<p>E2E page body</p>', '<p>E2E English body</p>', NULL, 0, 1, 'pages/e2e-bg.jpg', unixepoch()*1000 - 86400000),
  ('e2e_page_draft', 'e2e-page-draft', 'E2E Draft page', NULL, NULL, '<p>Draft body</p>', NULL, NULL, 1, 0, NULL, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO event_attendees (id, event_id, email, first_name, last_name, anonymous, attendee_nr, preferences_json, created_at, updated_at)
VALUES
  ('e2e_att_1', 'e2e_event_published', 'attendee-one@example.invalid', 'First', 'Attendee', 0, 10, '{}', unixepoch()*1000, unixepoch()*1000),
  ('e2e_att_2', 'e2e_event_published', 'attendee-two@example.invalid', 'Second', 'Attendee', 1, 20, '{}', unixepoch()*1000 + 1, unixepoch()*1000 + 1);

INSERT OR REPLACE INTO event_registration_fields (id, event_id, name, label_sv, field_type, required, public_info, hide_for_avec, choice_list, choice_number)
VALUES ('e2e_field_diet', 'e2e_event_published', 'diet', 'Dietary needs', 'text', 0, 1, 0, '', 10);

INSERT OR REPLACE INTO membership_types (id, name, permission_profile, created_at)
VALUES ('e2e_mt_member', 'E2E Member', 'ordinary', unixepoch()*1000);

INSERT OR REPLACE INTO publication_collections (id, slug, title_sv, title_en, title_fi, description, cover_image_key, access_mode, password_hash, is_active, sort_order, created_at)
VALUES
  ('e2e_col_public', 'e2e-collection', 'E2E Collection', 'E2E Collection EN', NULL, 'E2E collection description', 'editor/e2e-cover.jpg', 'public', NULL, 1, 1, unixepoch()*1000),
  ('e2e_col_members', 'e2e-members-collection', 'E2E Members Collection', NULL, NULL, '', NULL, 'membership_types', NULL, 1, 2, unixepoch()*1000),
  ('e2e_col_hidden', 'e2e-hidden-collection', 'E2E Hidden Collection', NULL, NULL, '', NULL, 'hidden', NULL, 0, 3, unixepoch()*1000);

INSERT OR REPLACE INTO publication_collection_allowed_types (id, collection_id, membership_type_id)
VALUES ('e2e_col_allowed', 'e2e_col_members', 'e2e_mt_member');

INSERT OR REPLACE INTO publications (id, collection_id, slug, title_sv, title_en, title_fi, description, storage_key, redirect_url, cover_image_key, is_public, requires_login, published_at, created_at)
VALUES
  ('e2e_pub_issue_1', 'e2e_col_public', 'e2e-issue-1', 'E2E Issue One', 'E2E Issue One EN', NULL, 'First issue description', 'publications/e2e-issue-1.pdf', NULL, 'editor/e2e-issue-cover.jpg', 1, 0, unixepoch()*1000 - 86400000, unixepoch()*1000 - 86400000),
  ('e2e_pub_issue_2', 'e2e_col_public', 'e2e-issue-2', 'E2E Issue Two', NULL, NULL, '', NULL, 'https://example.org/issue-2', NULL, 0, 1, unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO poll_questions (id, question_sv, question_en, question_fi, restriction, allow_multiple, required_multiple_choices, show_results, ended, published_at, closes_at, created_at)
VALUES
  ('e2e_poll_open', 'E2E Open poll?', 'E2E Open poll EN?', NULL, 'members', 0, NULL, 0, 0, unixepoch()*1000 - 86400000, NULL, unixepoch()*1000 - 86400000),
  ('e2e_poll_draft', 'E2E Draft poll?', NULL, NULL, 'anyone', 0, NULL, 0, 0, NULL, NULL, unixepoch()*1000 - 2*86400000),
  ('e2e_poll_ended', 'E2E Ended poll?', NULL, NULL, 'ordinary_members', 0, NULL, 1, 1, unixepoch()*1000 - 3*86400000, NULL, unixepoch()*1000 - 3*86400000);

INSERT OR REPLACE INTO poll_choices (id, question_id, label_sv, label_en, label_fi, votes, sort_order)
VALUES
  ('e2e_poll_choice_open_1', 'e2e_poll_open', 'First option', 'First option EN', NULL, 3, 0),
  ('e2e_poll_choice_open_2', 'e2e_poll_open', 'Second option', 'Second option EN', NULL, 1, 1),
  ('e2e_poll_choice_draft_1', 'e2e_poll_draft', 'Draft A', NULL, NULL, 0, 0),
  ('e2e_poll_choice_draft_2', 'e2e_poll_draft', 'Draft B', NULL, NULL, 0, 1),
  ('e2e_poll_choice_ended_1', 'e2e_poll_ended', 'Ended A', NULL, NULL, 2, 0),
  ('e2e_poll_choice_ended_2', 'e2e_poll_ended', 'Ended B', NULL, NULL, 0, 1);

INSERT OR REPLACE INTO archive_collections (id, slug, title_sv, title_en, title_fi, collection_type, hide_for_gulis, published_at, created_at)
VALUES
  ('e2e_arc_docs', 'e2e-archive', 'E2E Archive Collection', 'E2E Archive EN', NULL, 'documents', 0, unixepoch()*1000 - 86400000, unixepoch()*1000 - 3*86400000),
  ('e2e_arc_hidden', 'e2e-hidden-archive', 'E2E Hidden Archive', NULL, NULL, 'documents', 1, unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 2*86400000),
  ('e2e_arc_files', 'e2e-public-files', 'E2E Public Files', NULL, NULL, 'public_files', 0, unixepoch()*1000 - 3*86400000, unixepoch()*1000 - 86400000);

INSERT OR REPLACE INTO archive_documents (id, collection_id, title, storage_key, is_public_file, created_at)
VALUES
  ('e2e_doc_1', 'e2e_arc_docs', 'E2E Document One', 'archive/e2e-archive/e2e-one.pdf', 0, unixepoch()*1000 - 3600000),
  ('e2e_doc_2', 'e2e_arc_docs', 'E2E Document Two', 'archive/e2e-archive/e2e-two.pdf', 0, unixepoch()*1000 - 7200000);

INSERT OR REPLACE INTO exam_archives (id, slug, title, course_code, hide_for_gulis, published_at, created_at)
VALUES
  ('e2e_exam_math', 'e2e-math', 'E2E Mathematics', 'MAT111', 0, unixepoch()*1000 - 86400000, unixepoch()*1000 - 3*86400000),
  ('e2e_exam_hidden', 'e2e-hidden-exam', 'E2E Hidden Physics', 'PHY101', 1, unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO exam_files (id, archive_id, title, storage_key, created_at)
VALUES
  ('e2e_exam_file_1', 'e2e_exam_math', 'E2E Exam One', 'exambank/e2e-math/one.pdf', unixepoch()*1000 - 3600000),
  ('e2e_exam_file_2', 'e2e_exam_math', 'E2E Exam Two', 'exambank/e2e-math/two.pdf', unixepoch()*1000 - 7200000);

INSERT OR REPLACE INTO exam_bank_settings (id, require_sign_in, password_hash, updated_at)
VALUES ('e2e_exam_settings', 1, NULL, unixepoch()*1000);

INSERT OR REPLACE INTO bookable_rooms (id, slug, name_sv, name_en, name_fi, description_sv, description_en, description_fi, code_generation, rotated_at, bookable_from_minutes, bookable_until_minutes, booking_code_hash, is_active, created_at)
VALUES
  ('e2e_room_grand', 'e2e-grand', 'E2E Grand Hall', 'E2E Grand Hall EN', NULL, 'E2E grand room description', 'E2E grand room EN description', NULL, 1, NULL, 480, 1320, '', 1, unixepoch()*1000 - 86400000),
  ('e2e_room_small', 'e2e-small', 'E2E Small Room', NULL, NULL, '', NULL, NULL, 3, NULL, NULL, NULL, '', 0, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO room_closures (id, room_id, starts_at, ends_at, description)
VALUES
  ('e2e_closure_1', 'e2e_room_grand', unixepoch()*1000 + 86400000, unixepoch()*1000 + 2*86400000, 'E2E Holiday'),
  ('e2e_closure_2', 'e2e_room_small', unixepoch()*1000 + 3*86400000, unixepoch()*1000 + 4*86400000, 'E2E Cleaning');

INSERT OR REPLACE INTO room_bookings (id, room_id, title, booker_name, booker_email, purpose, starts_at, ends_at, status, created_at)
VALUES
  ('e2e_booking_confirmed', 'e2e_room_grand', 'E2E Board meeting', 'Alice Booker', 'alice@example.invalid', 'E2E board work', unixepoch()*1000 + 5*86400000, unixepoch()*1000 + 5*86400000 + 7200000, 'confirmed', unixepoch()*1000 - 86400000),
  ('e2e_booking_cancelled', 'e2e_room_small', 'E2E Study session', 'Bob Booker', 'bob@example.invalid', '', unixepoch()*1000 - 2*86400000, unixepoch()*1000 - 2*86400000 + 7200000, 'cancelled', unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO attendance_events (id, slug, title, description, start_at, end_at, allow_non_members, code_secret, code_validity_seconds, created_at)
VALUES
  ('e2e_att_event_open', 'e2e-meeting', 'E2E Attendance Meeting', 'E2E meeting description', unixepoch()*1000 + 86400000, unixepoch()*1000 + 86400000 + 7200000, 1, 'JBSWY3DPEHPK3PXP', 30, unixepoch()*1000 - 86400000),
  ('e2e_att_event_members', 'e2e-members-only', 'E2E Members Meeting', '', unixepoch()*1000 + 2*86400000, NULL, 0, 'KRSXG5CTMVRXEZLU', 60, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO attendance_non_members (id, name, normalized_name)
VALUES
  ('e2e_guest_1', 'E2E Guest One', 'e2e guest one'),
  ('e2e_guest_2', 'E2E Guest Two', 'e2e guest two');

INSERT OR REPLACE INTO attendance_polls (id, question_id, event_id)
VALUES
  ('e2e_att_poll_link', 'e2e_poll_open', 'e2e_att_event_open'),
  ('e2e_att_poll_link_ended', 'e2e_poll_ended', 'e2e_att_event_members');

INSERT OR REPLACE INTO functionary_roles (id, title_sv, title_en, title_fi, is_board, is_tutor, sort_order)
VALUES
  ('e2e_role_chair', 'E2E Chairperson', 'E2E Chair', 'E2E Puheenjohtaja', 1, 0, 1),
  ('e2e_role_tutor', 'E2E Tutor', 'E2E Tutor EN', NULL, 0, 1, 2),
  ('e2e_role_other', 'E2E Committee', NULL, NULL, 0, 0, 3);

INSERT OR REPLACE INTO functionary_assignments (id, role_id, user_id, display_name, year, created_at)
VALUES
  ('e2e_assign_chair_2026', 'e2e_role_chair', 'e2e_admin', 'E2E Admin', 2026, unixepoch()*1000),
  ('e2e_assign_chair_2025', 'e2e_role_chair', 'e2e_admin', 'E2E Admin', 2025, unixepoch()*1000 - 1000),
  ('e2e_assign_tutor_2026', 'e2e_role_tutor', NULL, 'E2E Guest Tutor', 2026, unixepoch()*1000 - 2000),
  ('e2e_assign_other_2025', 'e2e_role_other', NULL, 'E2E Committee Person', 2025, unixepoch()*1000 - 3000);

INSERT OR REPLACE INTO alumni_email_recipients (id, email)
VALUES
  ('e2e_alumni_1', 'e2e-alumni-one@example.invalid'),
  ('e2e_alumni_2', 'e2e-alumni-two@example.invalid');

INSERT OR REPLACE INTO alumni_submissions (id, email, full_name, graduation_year, operation, payload_json, sheet_reference, synced_at, created_at)
VALUES
  ('e2e_submission_1', 'alice.alumni@example.invalid', 'E2E Alumni Alice', 2020, 'CREATE', '{"phone":"+358 40 1234567","newsletter":true}', 'Sheet!A2', unixepoch()*1000 - 86400000, unixepoch()*1000 - 86400000),
  ('e2e_submission_2', 'bob.alumni@example.invalid', 'E2E Alumni Bob', NULL, 'UPDATE', '{"city":"Helsinki"}', NULL, NULL, unixepoch()*1000 - 2*86400000),
  ('e2e_submission_3', 'carol.alumni@example.invalid', 'E2E Alumni Carol', 2019, 'CREATE', '{}', NULL, NULL, unixepoch()*1000 - 3*86400000);

INSERT OR REPLACE INTO feedback_settings (id, intro_text_sv, intro_text_en, intro_text_fi, updated_at)
VALUES ('e2e_feedback_settings', '', '', '', unixepoch()*1000);

INSERT OR REPLACE INTO feedback_recipients (id, email, is_active)
VALUES
  ('e2e_fb_rec_1', 'feedback-one@example.invalid', 1),
  ('e2e_fb_rec_2', 'feedback-two@example.invalid', 0);

INSERT OR REPLACE INTO feedback_submissions (id, email, message, created_at)
VALUES
  ('e2e_fb_sub_1', 'alice.feedback@example.invalid', 'E2E feedback from Alice', unixepoch()*1000 - 86400000),
  ('e2e_fb_sub_2', NULL, 'E2E anonymous feedback', unixepoch()*1000 - 2*86400000),
  ('e2e_fb_sub_3', 'bob.feedback@example.invalid', 'E2E feedback from Bob', unixepoch()*1000 - 3*86400000);

INSERT OR REPLACE INTO harassment_recipients (id, email, is_active)
VALUES
  ('e2e_har_rec_1', 'harassment-one@example.invalid', 1),
  ('e2e_har_rec_2', 'harassment-two@example.invalid', 0);

INSERT OR REPLACE INTO harassment_reports (id, email, message, is_reviewed, created_at)
VALUES
  ('e2e_har_rep_1', 'alice.report@example.invalid', 'E2E report from Alice', 0, unixepoch()*1000 - 86400000),
  ('e2e_har_rep_2', NULL, 'E2E anonymous report', 1, unixepoch()*1000 - 2*86400000),
  ('e2e_har_rep_3', 'bob.report@example.invalid', 'E2E report from Bob', 0, unixepoch()*1000 - 3*86400000);

INSERT OR REPLACE INTO ad_banners (id, name, target_url, image_url, is_active, sort_order, created_at)
VALUES
  ('e2e_ad_1', 'E2E Sponsor One', 'https://sponsor-one.example', 'https://cdn.example/one.png', 1, 1, unixepoch()*1000 - 86400000),
  ('e2e_ad_2', 'E2E Sponsor Two', 'https://sponsor-two.example', '', 0, 2, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only)
VALUES
  ('e2e_nav_home', NULL, 'E2E Home', 'E2E Home EN', NULL, '/', 10, 0),
  ('e2e_nav_group', NULL, 'E2E Members', NULL, NULL, '', 20, 0),
  ('e2e_nav_child', 'e2e_nav_group', 'E2E Member Area', 'E2E Member Area EN', NULL, '/members', 30, 1),
  ('e2e_nav_about', NULL, 'E2E About', 'E2E About EN', 'E2E Tietoja', '/pages/about', 40, 0);

INSERT OR REPLACE INTO membership_types (id, name, permission_profile, created_at)
VALUES ('e2e_mt_senior', 'E2E Senior', 'senior', unixepoch()*1000 + 1000);

INSERT OR REPLACE INTO subscriptions (id, legacy_id, name, price_cents, does_expire, renewal_scale, renewal_period)
VALUES
  ('e2e_sub_annual', NULL, 'E2E Annual', 1500, 1, 'year', 1),
  ('e2e_sub_lifetime', NULL, 'E2E Lifetime', 10000, 0, NULL, NULL),
  ('e2e_sub_unused', NULL, 'E2E Monthly', 500, 1, 'month', 1);

INSERT OR REPLACE INTO subscription_payments (id, legacy_id, user_id, subscription_id, date_paid, date_expires, amount_paid_cents, created_at)
VALUES
  ('e2e_pay_1', NULL, 'e2e_admin', 'e2e_sub_annual', unixepoch()*1000 - 86400000, unixepoch()*1000 + 30*86400000, 1500, unixepoch()*1000 - 86400000),
  ('e2e_pay_2', NULL, 'e2e_admin', 'e2e_sub_lifetime', unixepoch()*1000 - 2*86400000, NULL, 10000, unixepoch()*1000 - 2*86400000),
  ('e2e_pay_3', NULL, 'e2e_admin', 'e2e_sub_annual', unixepoch()*1000 - 365*86400000, unixepoch()*1000 - 10*86400000, 1500, unixepoch()*1000 - 365*86400000);

INSERT OR REPLACE INTO expense_signatures (id, name, storage_key, is_active, created_by_id, created_at, updated_at)
VALUES ('e2e_signature', 'E2E Treasurer', 'expenses/signatures/2026/e2e.png', 1, 'e2e_admin', unixepoch()*1000, unixepoch()*1000);

INSERT OR REPLACE INTO expense_claims (id, legacy_id, submitted_by_id, recipient_name, description, amount_cents, payment_method, bank_account, status, reviewed_by_id, reviewed_at, signed_by_id, treasurer_signature_date, pdf_storage_key, created_at)
VALUES
  ('e2e_claim_approved', NULL, 'e2e_admin', 'E2E Recipient', 'E2E approved claim', 1200, 'bank', 'FI21 1234 5600 0007 85', 'approved', 'e2e_admin', unixepoch()*1000 - 86400000, 'e2e_admin', unixepoch()*1000 - 86400000, NULL, unixepoch()*1000 - 86400000),
  ('e2e_claim_pending', NULL, 'e2e_admin', 'E2E Pending Recipient', 'E2E pending claim', 2500, 'cash', '', 'pending', NULL, NULL, NULL, NULL, NULL, unixepoch()*1000 - 2*86400000),
  ('e2e_claim_rejected', NULL, 'e2e_admin', 'E2E Rejected Recipient', 'E2E rejected claim', 500, 'bank', '', 'rejected', NULL, NULL, NULL, NULL, NULL, unixepoch()*1000 - 3*86400000),
  ('e2e_claim_action', NULL, 'e2e_member', 'E2E Action Recipient', 'E2E action claim', 1000, 'bank', 'FI21 1234 5600 0007 85', 'pending', NULL, NULL, NULL, NULL, NULL, unixepoch()*1000 - 4*86400000);

INSERT OR REPLACE INTO event_billing_configurations (id, legacy_id, event_id, integration_type, due_date, base_price_cents, price_selector, selection_prices_json, currency, created_at)
VALUES
  ('e2e_bill_cfg_published', NULL, 'e2e_event_published', 'invoice', unixepoch()*1000 + 14*86400000, 1500, 'drink_option', '{"Alkohol":2000,"Alkoholfritt":1500}', 'EUR', unixepoch()*1000 - 86400000),
  ('e2e_bill_cfg_draft', NULL, 'e2e_event_draft', 'stripe', unixepoch()*1000 + 21*86400000, 2500, NULL, '{}', 'EUR', unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO event_invoices (id, legacy_id, event_id, attendee_id, invoice_number, reference_number, amount_cents, currency, invoice_date, due_date, created_at)
VALUES
  ('e2e_inv_1', NULL, 'e2e_event_published', 'e2e_att_1', 'E2E-INV-1001', '1234567', 1500, 'EUR', unixepoch()*1000 - 86400000, unixepoch()*1000 + 14*86400000, unixepoch()*1000 - 86400000),
  ('e2e_inv_2', NULL, 'e2e_event_published', 'e2e_att_2', 'E2E-INV-1002', '7654321', 1500, 'EUR', unixepoch()*1000 - 2*86400000, unixepoch()*1000 + 14*86400000, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO staff_groups (id, legacy_id, name, description, is_system, created_at, updated_at)
VALUES
  ('e2e_group_system', NULL, 'E2E System Group', 'E2E system group description', 1, unixepoch()*1000, unixepoch()*1000),
  ('e2e_group_custom', NULL, 'E2E Custom Group', 'E2E custom group description', 0, unixepoch()*1000, unixepoch()*1000);

INSERT OR REPLACE INTO permissions (key, area, resource, action, label, description, kind, created_at, updated_at)
VALUES ('events.event.view', 'events', 'event', 'view', 'View events', 'View events in the admin workbench.', 'action', unixepoch()*1000, unixepoch()*1000);

INSERT OR REPLACE INTO staff_group_permissions (group_id, permission_key)
VALUES ('e2e_group_system', 'events.event.view');

INSERT OR REPLACE INTO admin_audit_log (id, actor_user_id, action, target_type, target_id, summary, details_json, created_at)
VALUES
  ('e2e_audit_1', 'e2e_admin', 'group.create', 'staff_group', 'e2e_group_custom', 'E2E created group', NULL, unixepoch()*1000 - 3600000),
  ('e2e_audit_2', 'e2e_admin', 'member.password.reset', 'member', 'e2e_admin', 'E2E reset password', NULL, unixepoch()*1000 - 7200000);

INSERT OR REPLACE INTO agent_oauth_clients (id, client_id, client_secret_hash, name, redirect_uris_json, allowed_scopes_json, is_public, created_at)
VALUES
  ('e2e_oauth_public', 'e2e-public-client', NULL, 'E2E Public Client', '["http://127.0.0.1:8788/callback"]', '["read:events"]', 1, unixepoch()*1000 - 86400000),
  ('e2e_oauth_confidential', 'e2e-confidential-client', NULL, 'E2E Confidential Client', '["https://example.invalid/callback"]', '["read:events"]', 0, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO agent_access_tokens (id, user_id, client_id, name, token_prefix, token_hash, scopes_json, expires_at, revoked_at, last_used_at, created_at)
VALUES
  ('e2e_tok_active', 'e2e_admin', 'e2e-public-client', 'E2E Active Token', 'e2e_tok_a', 'e2e_hash_a', '["read:events"]', unixepoch()*1000 + 86400000, NULL, NULL, unixepoch()*1000 - 86400000),
  ('e2e_tok_revoked', 'e2e_admin', 'e2e-confidential-client', 'E2E Revoked Token', 'e2e_tok_r', 'e2e_hash_r', '["read:events"]', NULL, unixepoch()*1000 - 3600000, NULL, unixepoch()*1000 - 2*86400000);

INSERT OR REPLACE INTO agent_audit_logs (id, user_id, token_id, tool_name, action, outcome, summary, created_at)
VALUES
  ('e2e_agent_audit_1', 'e2e_admin', 'e2e_tok_active', 'events.list', 'read', 'ok', '{"count":2}', unixepoch()*1000 - 86400000),
  ('e2e_agent_audit_2', 'e2e_admin', 'e2e_tok_revoked', 'token.revoke', 'write', 'ok', '{"revokedPrefix":"e2e_tok_r"}', unixepoch()*1000 - 2*86400000);
