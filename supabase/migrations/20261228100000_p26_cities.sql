-- Phase 2.6, R7: all of Pakistan (docs/phases/phase-2.6.md §5B.1 points 11 and 12, §5B.2 decisions 1 and 13).
-- Forward-only, additive. The previous app version keeps working: it asks for open cities only.
--
--  1. cities: region (for grouping), aliases (other spellings, for search), is_focus (where the ground work is).
--  2. The list: the main town of every district and every town of 100,000 people or more.
--  3. A city that is switched off can still be read, so its name shows everywhere. It can't be chosen: see 4.
--  4. profiles: moving to a closed city is refused by the database too. Staying in one is fine.
--  5. The audit row of a city change also says which city, and the new focus marker.
--
-- SOURCE of the list: Pakistan Bureau of Statistics, 7th Population and Housing Census 2023, "Urban localities by
-- population size" (Table 2 of the province reports) for the towns of 100,000 or more, and its districts for the
-- main towns. Two cantonment boards of that table are left out because they are part of a listed place
-- (Gujranwala Cantonment, Bholari). Azad Kashmir and Gilgit-Baltistan are not in those tables: here it is the
-- main town of each district. The groups only sort a list; they say nothing about borders.
-- The Urdu names are drafts for the beta review.
set local lock_timeout = '3s';

-- 1 ===========================================================================================
-- region stays nullable: a city added without one (tests, the SQL editor) shows under "Other places".
alter table public.cities
  add column region text check (region in (
    'islamabad', 'punjab', 'sindh', 'khyber-pakhtunkhwa', 'balochistan', 'azad-kashmir', 'gilgit-baltistan')),
  add column aliases text[] not null default '{}'
    check (cardinality(aliases) <= 12 and char_length(array_to_string(aliases, '')) <= 400),
  add column is_focus boolean not null default false;

comment on column public.cities.region is 'Province or region, only to group the list. Names are in packages/i18n (cities.regions).';
comment on column public.cities.aliases is 'Other spellings and names people search for ("Pindi", "D.I. Khan").';
comment on column public.cities.is_focus is 'Where the ground work is: first in the picker, and the only cities on the ambassador screens. Not the same as open (is_live).';

create index cities_region_idx on public.cities (region);

-- 2 ===========================================================================================
insert into public.cities (region, slug, name_en, name_ur, aliases) values
  -- Islamabad
  ('islamabad', 'islamabad', 'Islamabad', 'اسلام آباد', '{Isb,"Islamabad Capital Territory",ICT}'),

  -- Punjab
  ('punjab', 'ahmedpur-east', 'Ahmedpur East', 'احمد پور شرقیہ', '{"Ahmadpur East","Ahmedpur Sharqia"}'),
  ('punjab', 'arifwala', 'Arifwala', 'عارف والا', '{"Arif Wala"}'),
  ('punjab', 'attock', 'Attock', 'اٹک', '{Campbellpur,"Attock City"}'),
  ('punjab', 'bahawalnagar', 'Bahawalnagar', 'بہاولنگر', '{"Bahawal Nagar","بہاول نگر"}'),
  ('punjab', 'bahawalpur', 'Bahawalpur', 'بہاولپور', '{"Bahawal Pur",BWP,"بہاول پور"}'),
  ('punjab', 'bhakkar', 'Bhakkar', 'بھکر', '{Bhakar}'),
  ('punjab', 'bhalwal', 'Bhalwal', 'بھلوال', '{}'),
  ('punjab', 'burewala', 'Burewala', 'بورے والا', '{Boorewala,"Burewala Mandi"}'),
  ('punjab', 'chakwal', 'Chakwal', 'چکوال', '{}'),
  ('punjab', 'chichawatni', 'Chichawatni', 'چیچہ وطنی', '{Chichawatani,"Chicha Watni"}'),
  ('punjab', 'chiniot', 'Chiniot', 'چنیوٹ', '{Chiniut}'),
  ('punjab', 'chishtian', 'Chishtian', 'چشتیاں', '{"Chishtian Mandi",Chishtiyan}'),
  ('punjab', 'daska', 'Daska', 'ڈسکہ', '{}'),
  ('punjab', 'dera-ghazi-khan', 'Dera Ghazi Khan', 'ڈیرہ غازی خان', '{"D.G. Khan","DG Khan","DGK","ڈی جی خان"}'),
  ('punjab', 'dipalpur', 'Dipalpur', 'دیپالپور', '{Depalpur,Deepalpur,"دیپال پور"}'),
  ('punjab', 'faisalabad', 'Faisalabad', 'فیصل آباد', '{Lyallpur,FSD}'),
  ('punjab', 'farooqabad', 'Farooqabad', 'فاروق آباد', '{Farouqabad}'),
  ('punjab', 'ferozwala', 'Ferozwala', 'فیروز والا', '{Ferozewala,"Feroz Wala"}'),
  ('punjab', 'gojra', 'Gojra', 'گوجرہ', '{}'),
  ('punjab', 'gujar-khan', 'Gujar Khan', 'گوجر خان', '{"Gujjar Khan"}'),
  ('punjab', 'gujranwala', 'Gujranwala', 'گوجرانوالہ', '{Gujranwalla,Gujrawala,"Gujranwala Cantt"}'),
  ('punjab', 'gujrat', 'Gujrat', 'گجرات', '{Gujarat}'),
  ('punjab', 'hafizabad', 'Hafizabad', 'حافظ آباد', '{}'),
  ('punjab', 'haroonabad', 'Haroonabad', 'ہارون آباد', '{Harunabad}'),
  ('punjab', 'hasilpur', 'Hasilpur', 'حاصل پور', '{"Hasil Pur"}'),
  ('punjab', 'haveli-lakha', 'Haveli Lakha', 'حویلی لکھا', '{}'),
  ('punjab', 'jalalpur-jattan', 'Jalalpur Jattan', 'جلالپور جٹاں', '{"Jalal Pur Jattan","جلال پور جٹاں"}'),
  ('punjab', 'jampur', 'Jampur', 'جام پور', '{"Jam Pur"}'),
  ('punjab', 'jaranwala', 'Jaranwala', 'جڑانوالہ', '{}'),
  ('punjab', 'jatoi', 'Jatoi', 'جتوئی', '{}'),
  ('punjab', 'jauharabad', 'Jauharabad', 'جوہر آباد', '{Joharabad}'),
  ('punjab', 'jhang', 'Jhang', 'جھنگ', '{"Jhang Sadar","Jhang Maghiana"}'),
  ('punjab', 'jhelum', 'Jhelum', 'جہلم', '{Jehlum}'),
  ('punjab', 'kamalia', 'Kamalia', 'کمالیہ', '{}'),
  ('punjab', 'kamoke', 'Kamoke', 'کامونکی', '{Kamoki,Kamonke,"کامونکے"}'),
  ('punjab', 'kasur', 'Kasur', 'قصور', '{Qasur}'),
  ('punjab', 'khanewal', 'Khanewal', 'خانیوال', '{Khanewala}'),
  ('punjab', 'khanpur', 'Khanpur', 'خان پور', '{"Khan Pur","Khanpur Katora"}'),
  ('punjab', 'kharian', 'Kharian', 'کھاریاں', '{"Kharian Cantt"}'),
  ('punjab', 'khushab', 'Khushab', 'خوشاب', '{}'),
  ('punjab', 'kot-abdul-malik', 'Kot Abdul Malik', 'کوٹ عبدالمالک', '{}'),
  ('punjab', 'kot-addu', 'Kot Addu', 'کوٹ ادو', '{"Kot Adu"}'),
  ('punjab', 'kot-radha-kishan', 'Kot Radha Kishan', 'کوٹ رادھا کشن', '{}'),
  ('punjab', 'lahore', 'Lahore', 'لاہور', '{LHR,Lahor}'),
  ('punjab', 'lala-musa', 'Lala Musa', 'لالہ موسیٰ', '{Lalamusa}'),
  ('punjab', 'layyah', 'Layyah', 'لیہ', '{Leiah,Layya}'),
  ('punjab', 'lodhran', 'Lodhran', 'لودھراں', '{}'),
  ('punjab', 'ludhewala-waraich', 'Ludhewala Waraich', 'لدھے والا وڑائچ', '{"Ladhewala Waraich"}'),
  ('punjab', 'mailsi', 'Mailsi', 'میلسی', '{}'),
  ('punjab', 'mandi-bahauddin', 'Mandi Bahauddin', 'منڈی بہاؤالدین', '{"M.B. Din","MB Din","Mandi Baha ud Din","منڈی بہاء الدین"}'),
  ('punjab', 'mian-channu', 'Mian Channu', 'میاں چنوں', '{"Mian Channun",Mianchannu}'),
  ('punjab', 'mianwali', 'Mianwali', 'میانوالی', '{}'),
  ('punjab', 'multan', 'Multan', 'ملتان', '{MUX}'),
  ('punjab', 'muridke', 'Muridke', 'مریدکے', '{Muridkay}'),
  ('punjab', 'murree', 'Murree', 'مری', '{Muree,Marri}'),
  ('punjab', 'muzaffargarh', 'Muzaffargarh', 'مظفر گڑھ', '{"Muzaffar Garh"}'),
  ('punjab', 'nankana-sahib', 'Nankana Sahib', 'ننکانہ صاحب', '{Nankana}'),
  ('punjab', 'narowal', 'Narowal', 'نارووال', '{}'),
  ('punjab', 'okara', 'Okara', 'اوکاڑہ', '{"Okara Cantt"}'),
  ('punjab', 'pakpattan', 'Pakpattan', 'پاکپتن', '{"Pakpattan Sharif","Pak Pattan","پاک پتن"}'),
  ('punjab', 'pasrur', 'Pasrur', 'پسرور', '{}'),
  ('punjab', 'pattoki', 'Pattoki', 'پتوکی', '{}'),
  ('punjab', 'phool-nagar', 'Phool Nagar', 'پھول نگر', '{"Bhai Pheru","Phul Nagar"}'),
  ('punjab', 'rahim-yar-khan', 'Rahim Yar Khan', 'رحیم یار خان', '{"R.Y. Khan","RY Khan",RYK}'),
  ('punjab', 'rajanpur', 'Rajanpur', 'راجن پور', '{"Rajan Pur"}'),
  ('punjab', 'rawalpindi', 'Rawalpindi', 'راولپنڈی', '{Pindi,RWP,"پنڈی"}'),
  ('punjab', 'renala-khurd', 'Renala Khurd', 'رینالہ خورد', '{}'),
  ('punjab', 'sadiqabad', 'Sadiqabad', 'صادق آباد', '{}'),
  ('punjab', 'sahiwal', 'Sahiwal', 'ساہیوال', '{Montgomery}'),
  ('punjab', 'sambrial', 'Sambrial', 'سمبڑیال', '{}'),
  ('punjab', 'samundri', 'Samundri', 'سمندری', '{}'),
  ('punjab', 'sangla-hill', 'Sangla Hill', 'سانگلہ ہل', '{"Sangla"}'),
  ('punjab', 'sargodha', 'Sargodha', 'سرگودھا', '{Sargoda}'),
  ('punjab', 'shakargarh', 'Shakargarh', 'شکر گڑھ', '{"Shakar Garh"}'),
  ('punjab', 'sheikhupura', 'Sheikhupura', 'شیخوپورہ', '{Shekhupura}'),
  ('punjab', 'shujabad', 'Shujabad', 'شجاع آباد', '{Shujaabad}'),
  ('punjab', 'sialkot', 'Sialkot', 'سیالکوٹ', '{SKT}'),
  ('punjab', 'talagang', 'Talagang', 'تلہ گنگ', '{"Tala Gang"}'),
  ('punjab', 'taunsa', 'Taunsa', 'تونسہ', '{"Taunsa Sharif","تونسہ شریف"}'),
  ('punjab', 'taxila', 'Taxila', 'ٹیکسلا', '{}'),
  ('punjab', 'toba-tek-singh', 'Toba Tek Singh', 'ٹوبہ ٹیک سنگھ', '{"T.T. Singh","TT Singh",Toba}'),
  ('punjab', 'vehari', 'Vehari', 'وہاڑی', '{}'),
  ('punjab', 'wah-cantonment', 'Wah Cantt', 'واہ کینٹ', '{Wah,"Wah Cantonment"}'),
  ('punjab', 'wazirabad', 'Wazirabad', 'وزیر آباد', '{}'),

  -- Sindh
  ('sindh', 'badin', 'Badin', 'بدین', '{}'),
  ('sindh', 'dadu', 'Dadu', 'دادو', '{}'),
  ('sindh', 'ghotki', 'Ghotki', 'گھوٹکی', '{}'),
  ('sindh', 'hyderabad', 'Hyderabad', 'حیدرآباد', '{"Hyderabad Sindh","حیدر آباد"}'),
  ('sindh', 'jacobabad', 'Jacobabad', 'جیکب آباد', '{}'),
  ('sindh', 'jamshoro', 'Jamshoro', 'جامشورو', '{Bholari,"جام شورو"}'),
  ('sindh', 'kandhkot', 'Kandhkot', 'کندھ کوٹ', '{Kashmore,"Kandh Kot","کشمور"}'),
  ('sindh', 'karachi', 'Karachi', 'کراچی', '{KHI,Kolachi,Malir,Korangi,Keamari}'),
  ('sindh', 'khairpur', 'Khairpur', 'خیرپور', '{"Khairpur Mirs","خیر پور"}'),
  ('sindh', 'kotri', 'Kotri', 'کوٹری', '{}'),
  ('sindh', 'larkana', 'Larkana', 'لاڑکانہ', '{Larkano}'),
  ('sindh', 'matiari', 'Matiari', 'مٹیاری', '{}'),
  ('sindh', 'mirpur-khas', 'Mirpur Khas', 'میرپور خاص', '{Mirpurkhas,MPK}'),
  ('sindh', 'mithi', 'Mithi', 'مٹھی', '{Tharparkar,Thar,"تھرپارکر"}'),
  ('sindh', 'moro', 'Moro', 'مورو', '{}'),
  ('sindh', 'naushahro-feroze', 'Naushahro Feroze', 'نوشہرو فیروز', '{"Naushahro Firoz","Naushero Feroze"}'),
  ('sindh', 'nawabshah', 'Nawabshah', 'نواب شاہ', '{"Shaheed Benazirabad",Benazirabad,"Nawab Shah"}'),
  ('sindh', 'qambar', 'Qambar', 'قمبر', '{Kambar,"Kamber Ali Khan","Qambar Ali Khan"}'),
  ('sindh', 'sanghar', 'Sanghar', 'سانگھڑ', '{}'),
  ('sindh', 'shahdadkot', 'Shahdadkot', 'شہدادکوٹ', '{"Shahdad Kot","شہداد کوٹ"}'),
  ('sindh', 'shahdadpur', 'Shahdadpur', 'شہدادپور', '{"Shahdad Pur","شہداد پور"}'),
  ('sindh', 'shikarpur', 'Shikarpur', 'شکارپور', '{"Shikar Pur","شکار پور"}'),
  ('sindh', 'sujawal', 'Sujawal', 'سجاول', '{}'),
  ('sindh', 'sukkur', 'Sukkur', 'سکھر', '{Sukhur,Sakhar}'),
  ('sindh', 'tando-adam', 'Tando Adam', 'ٹنڈو آدم', '{"Tando Adam Khan"}'),
  ('sindh', 'tando-allahyar', 'Tando Allahyar', 'ٹنڈو الہ یار', '{"Tando Allah Yar","ٹنڈو اللہ یار"}'),
  ('sindh', 'tando-muhammad-khan', 'Tando Muhammad Khan', 'ٹنڈو محمد خان', '{"T.M. Khan","TM Khan"}'),
  ('sindh', 'thatta', 'Thatta', 'ٹھٹھہ', '{Thatto,"ٹھٹہ"}'),
  ('sindh', 'umerkot', 'Umerkot', 'عمرکوٹ', '{Umarkot,Amarkot,"عمر کوٹ"}'),

  -- Khyber Pakhtunkhwa
  ('khyber-pakhtunkhwa', 'abbottabad', 'Abbottabad', 'ایبٹ آباد', '{Abbotabad,Abtabad,Atd}'),
  ('khyber-pakhtunkhwa', 'alpuri', 'Alpuri', 'الپوری', '{Shangla,"شانگلہ"}'),
  ('khyber-pakhtunkhwa', 'banna', 'Banna', 'بنہ', '{Allai,"الائی"}'),
  ('khyber-pakhtunkhwa', 'bannu', 'Bannu', 'بنوں', '{Banu}'),
  ('khyber-pakhtunkhwa', 'barikot', 'Barikot', 'بریکوٹ', '{Birkot}'),
  ('khyber-pakhtunkhwa', 'batkhela', 'Batkhela', 'بٹ خیلہ', '{Malakand,"مالاکنڈ"}'),
  ('khyber-pakhtunkhwa', 'battagram', 'Battagram', 'بٹگرام', '{Batagram}'),
  ('khyber-pakhtunkhwa', 'booni', 'Booni', 'بونی', '{"Upper Chitral",Buni}'),
  ('khyber-pakhtunkhwa', 'charsadda', 'Charsadda', 'چارسدہ', '{Charsada}'),
  ('khyber-pakhtunkhwa', 'chitral', 'Chitral', 'چترال', '{"Lower Chitral"}'),
  ('khyber-pakhtunkhwa', 'daggar', 'Daggar', 'ڈگر', '{Buner,"بونیر"}'),
  ('khyber-pakhtunkhwa', 'dassu', 'Dassu', 'داسو', '{Kohistan,"Upper Kohistan","کوہستان"}'),
  ('khyber-pakhtunkhwa', 'dera-ismail-khan', 'Dera Ismail Khan', 'ڈیرہ اسماعیل خان', '{"D.I. Khan","DI Khan",DIK,"ڈی آئی خان"}'),
  ('khyber-pakhtunkhwa', 'dir', 'Dir', 'دیر', '{"Upper Dir","Dir Upper"}'),
  ('khyber-pakhtunkhwa', 'ghalanai', 'Ghalanai', 'غلنئی', '{Mohmand,"مہمند"}'),
  ('khyber-pakhtunkhwa', 'hangu', 'Hangu', 'ہنگو', '{}'),
  ('khyber-pakhtunkhwa', 'haripur', 'Haripur', 'ہری پور', '{"Hari Pur"}'),
  ('khyber-pakhtunkhwa', 'judba', 'Judba', 'جدبا', '{Torghar,"Tor Ghar","تورغر"}'),
  ('khyber-pakhtunkhwa', 'kabal', 'Kabal', 'کبل', '{}'),
  ('khyber-pakhtunkhwa', 'kalaya', 'Kalaya', 'کلایہ', '{Orakzai,"اورکزئی"}'),
  ('khyber-pakhtunkhwa', 'karak', 'Karak', 'کرک', '{}'),
  ('khyber-pakhtunkhwa', 'khar', 'Khar', 'خار', '{Bajaur,"باجوڑ"}'),
  ('khyber-pakhtunkhwa', 'kohat', 'Kohat', 'کوہاٹ', '{}'),
  ('khyber-pakhtunkhwa', 'lakki-marwat', 'Lakki Marwat', 'لکی مروت', '{Lakki}'),
  ('khyber-pakhtunkhwa', 'landi-kotal', 'Landi Kotal', 'لنڈی کوتل', '{Khyber,Jamrud,"خیبر","جمرود"}'),
  ('khyber-pakhtunkhwa', 'mansehra', 'Mansehra', 'مانسہرہ', '{Mansera}'),
  ('khyber-pakhtunkhwa', 'mardan', 'Mardan', 'مردان', '{}'),
  ('khyber-pakhtunkhwa', 'mingora', 'Mingora', 'مینگورہ', '{Swat,"Saidu Sharif","سوات","سیدو شریف"}'),
  ('khyber-pakhtunkhwa', 'miranshah', 'Miranshah', 'میران شاہ', '{"North Waziristan","Miran Shah","شمالی وزیرستان"}'),
  ('khyber-pakhtunkhwa', 'nowshera', 'Nowshera', 'نوشہرہ', '{Naushera}'),
  ('khyber-pakhtunkhwa', 'parachinar', 'Parachinar', 'پاراچنار', '{Kurram,"پارہ چنار","کرم"}'),
  ('khyber-pakhtunkhwa', 'pattan', 'Pattan', 'پٹن', '{"Lower Kohistan","Kolai Palas"}'),
  ('khyber-pakhtunkhwa', 'peshawar', 'Peshawar', 'پشاور', '{Pekhawar,Pishawar,PEW}'),
  ('khyber-pakhtunkhwa', 'shabqadar', 'Shabqadar', 'شبقدر', '{}'),
  ('khyber-pakhtunkhwa', 'swabi', 'Swabi', 'صوابی', '{}'),
  ('khyber-pakhtunkhwa', 'tank', 'Tank', 'ٹانک', '{}'),
  ('khyber-pakhtunkhwa', 'timergara', 'Timergara', 'تیمرگرہ', '{"Lower Dir","Dir Lower"}'),
  ('khyber-pakhtunkhwa', 'wana', 'Wana', 'وانا', '{"South Waziristan","جنوبی وزیرستان"}'),

  -- Balochistan
  ('balochistan', 'awaran', 'Awaran', 'آواران', '{}'),
  ('balochistan', 'barkhan', 'Barkhan', 'بارکھان', '{}'),
  ('balochistan', 'chaman', 'Chaman', 'چمن', '{}'),
  ('balochistan', 'dalbandin', 'Dalbandin', 'دالبندین', '{Chagai,"چاغی"}'),
  ('balochistan', 'dera-allah-yar', 'Dera Allah Yar', 'ڈیرہ اللہ یار', '{Jafarabad,"Jhat Pat","جعفر آباد"}'),
  ('balochistan', 'dera-bugti', 'Dera Bugti', 'ڈیرہ بگٹی', '{Sui}'),
  ('balochistan', 'dera-murad-jamali', 'Dera Murad Jamali', 'ڈیرہ مراد جمالی', '{Nasirabad,"D.M. Jamali","نصیر آباد"}'),
  ('balochistan', 'dhadar', 'Dhadar', 'ڈھاڈر', '{Kachhi,Bolan,"Mach","کچھی"}'),
  ('balochistan', 'duki', 'Duki', 'دکی', '{}'),
  ('balochistan', 'gandawah', 'Gandawah', 'گنداواہ', '{"Jhal Magsi","جھل مگسی"}'),
  ('balochistan', 'gwadar', 'Gwadar', 'گوادر', '{Gawadar}'),
  ('balochistan', 'harnai', 'Harnai', 'ہرنائی', '{}'),
  ('balochistan', 'hub', 'Hub', 'حب', '{"Hub Chowki"}'),
  ('balochistan', 'kalat', 'Kalat', 'قلات', '{Qalat}'),
  ('balochistan', 'kharan', 'Kharan', 'خاران', '{}'),
  ('balochistan', 'khuzdar', 'Khuzdar', 'خضدار', '{}'),
  ('balochistan', 'killa-abdullah', 'Killa Abdullah', 'قلعہ عبداللہ', '{"Qila Abdullah","Qilla Abdullah"}'),
  ('balochistan', 'killa-saifullah', 'Killa Saifullah', 'قلعہ سیف اللہ', '{"Qila Saifullah","Qilla Saifullah"}'),
  ('balochistan', 'kohlu', 'Kohlu', 'کوہلو', '{}'),
  ('balochistan', 'loralai', 'Loralai', 'لورالائی', '{}'),
  ('balochistan', 'mastung', 'Mastung', 'مستونگ', '{}'),
  ('balochistan', 'musakhel', 'Musakhel', 'موسیٰ خیل', '{"Musa Khel","Musakhel Bazar"}'),
  ('balochistan', 'nushki', 'Nushki', 'نوشکی', '{Noshki}'),
  ('balochistan', 'panjgur', 'Panjgur', 'پنجگور', '{}'),
  ('balochistan', 'pishin', 'Pishin', 'پشین', '{}'),
  ('balochistan', 'quetta', 'Quetta', 'کوئٹہ', '{UET,Kuita}'),
  ('balochistan', 'sherani', 'Sherani', 'شیرانی', '{Shirani}'),
  ('balochistan', 'sibi', 'Sibi', 'سبی', '{}'),
  ('balochistan', 'sohbatpur', 'Sohbatpur', 'صحبت پور', '{"Sohbat Pur"}'),
  ('balochistan', 'surab', 'Surab', 'سوراب', '{Sorab,"Shaheed Sikandarabad"}'),
  ('balochistan', 'turbat', 'Turbat', 'تربت', '{Kech,"کیچ"}'),
  ('balochistan', 'usta-muhammad', 'Usta Muhammad', 'اوستہ محمد', '{"Usta Mohammad"}'),
  ('balochistan', 'uthal', 'Uthal', 'اوتھل', '{Lasbela,Bela,"لسبیلہ"}'),
  ('balochistan', 'washuk', 'Washuk', 'واشک', '{Washak}'),
  ('balochistan', 'zhob', 'Zhob', 'ژوب', '{"Fort Sandeman"}'),
  ('balochistan', 'ziarat', 'Ziarat', 'زیارت', '{}'),

  -- Azad Kashmir
  ('azad-kashmir', 'athmuqam', 'Athmuqam', 'اٹھمقام', '{Neelum,"Neelum Valley","وادی نیلم"}'),
  ('azad-kashmir', 'bagh', 'Bagh', 'باغ', '{}'),
  ('azad-kashmir', 'bhimber', 'Bhimber', 'بھمبر', '{Bhimbar}'),
  ('azad-kashmir', 'forward-kahuta', 'Forward Kahuta', 'فارورڈ کہوٹہ', '{Haveli,"حویلی"}'),
  ('azad-kashmir', 'hattian-bala', 'Hattian Bala', 'ہٹیاں بالا', '{Hattian,"Jhelum Valley"}'),
  ('azad-kashmir', 'kotli', 'Kotli', 'کوٹلی', '{}'),
  ('azad-kashmir', 'mirpur', 'Mirpur', 'میرپور', '{"Mirpur AJK","New Mirpur","میر پور"}'),
  ('azad-kashmir', 'muzaffarabad', 'Muzaffarabad', 'مظفر آباد', '{MZD}'),
  ('azad-kashmir', 'pallandri', 'Pallandri', 'پلندری', '{Palandri,Sudhnoti,"سدھنوتی"}'),
  ('azad-kashmir', 'rawalakot', 'Rawalakot', 'راولاکوٹ', '{Poonch,"Rawala Kot","پونچھ"}'),

  -- Gilgit-Baltistan
  ('gilgit-baltistan', 'aliabad', 'Aliabad', 'علی آباد', '{Hunza,Karimabad,"ہنزہ","کریم آباد"}'),
  ('gilgit-baltistan', 'astore', 'Astore', 'استور', '{Astor,Eidgah}'),
  ('gilgit-baltistan', 'chilas', 'Chilas', 'چلاس', '{Diamer,"دیامر"}'),
  ('gilgit-baltistan', 'gahkuch', 'Gahkuch', 'گاہکوچ', '{Ghizer,Gahkooch,"غذر"}'),
  ('gilgit-baltistan', 'gilgit', 'Gilgit', 'گلگت', '{}'),
  ('gilgit-baltistan', 'khaplu', 'Khaplu', 'خپلو', '{Ghanche,Khaplo,"گھانچھے"}'),
  ('gilgit-baltistan', 'kharmang', 'Kharmang', 'کھرمنگ', '{Tolti}'),
  ('gilgit-baltistan', 'nagar', 'Nagar', 'نگر', '{Nagir,"Nagar Khas"}'),
  ('gilgit-baltistan', 'shigar', 'Shigar', 'شگر', '{}'),
  ('gilgit-baltistan', 'skardu', 'Skardu', 'سکردو', '{Skardo,"اسکردو"}')
-- Peshawar, Lahore, Islamabad and Rawalpindi exist: their id, slug, names and time zone stay.
on conflict (slug) do update set region = excluded.region, aliases = excluded.aliases;

-- Everything on the list is open, also Rawalpindi (it was prepared but off).
update public.cities set is_live = true where region is not null and not is_live;
update public.cities set is_focus = true where slug = 'peshawar';

-- 3 ===========================================================================================
-- Names of closed cities are public reference data like the others. What a closed city can't do is decided by
-- is_live where it matters: complete_onboarding, can_host_plan, create_plan_for_host, the trigger below and the picker.
alter policy cities_select_live on public.cities using (true);

-- 4 ===========================================================================================
create function private.profiles_city_open()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.city_id is not null
     and not exists (select 1 from public.cities c where c.id = new.city_id and c.is_live) then
    raise exception 'city_closed' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function private.profiles_city_open() from public, anon, authenticated;

create trigger profiles_city_open before update of city_id on public.profiles
  for each row when (new.city_id is distinct from old.city_id)
  execute function private.profiles_city_open();

-- 5 ===========================================================================================
-- From its latest definition (20261226160300), plus the key of cities, categories and filter words, and is_focus.
create or replace function private.audit_admin_row(p_table text, p_op text, p_old jsonb, p_new jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row jsonb := coalesce(p_new, p_old);
  v_changed jsonb;
  v_target uuid;
begin
  if v_uid is null or not private.is_moderator() then
    return;
  end if;
  -- A moderator's own profile, own plans and own meeting points are not admin actions.
  if (p_table = 'profiles' and v_row ->> 'id' = v_uid::text)
     or (p_table = 'plans' and v_row ->> 'host_id' = v_uid::text)
     or (p_table = 'plan_private' and exists (
           select 1 from public.plans p where p.id::text = v_row ->> 'plan_id' and p.host_id = v_uid)) then
    return;
  end if;

  if p_op = 'UPDATE' then
    select coalesce(jsonb_agg(n.key order by n.key), '[]'::jsonb) into v_changed
    from jsonb_each(p_new) n
    where n.key <> 'updated_at' and n.value is distinct from (p_old -> n.key);
    if jsonb_array_length(v_changed) = 0 then
      return;
    end if;
  end if;

  if (v_row ->> 'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_target := (v_row ->> 'id')::uuid;
  end if;

  perform private.write_audit(v_uid, p_table || '.' || lower(p_op), p_table, v_target,
    jsonb_strip_nulls(jsonb_build_object(
      'changed', v_changed,
      -- Which country, city, category or filter word.
      'key', coalesce(v_row ->> 'iso_code', v_row ->> 'slug', v_row ->> 'term'),
      'new', nullif(jsonb_strip_nulls(jsonb_build_object(
        'status', p_new -> 'status', 'role', p_new -> 'role',
        'is_verified_host', p_new -> 'is_verified_host', 'is_live', p_new -> 'is_live', 'is_focus', p_new -> 'is_focus',
        'enabled', p_new -> 'enabled', 'public_signup', p_new -> 'public_signup',
        'is_active', p_new -> 'is_active',
        'signups_per_hour', p_new -> 'signups_per_hour',
        'email_signups_per_hour', p_new -> 'email_signups_per_hour',
        'signups_per_connection_per_hour', p_new -> 'signups_per_connection_per_hour',
        'hosts_need_checked_id', p_new -> 'hosts_need_checked_id')), '{}'::jsonb))));
end;
$$;
