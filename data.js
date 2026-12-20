/* HealthBridge AI - local data (no network, no dependencies)
 * Hackathon MVP. Safety rules: no diagnosis, no medicine names, no dosages, no invented statistics.
 * Health details stay in memory on this device only.
 */
(function () {
  'use strict';

  var DATA = {};

  DATA.LANGS = [
    { code: 'en', label: 'English' },
    { code: 'rm', label: 'Roman Urdu' },
    { code: 'ur', label: 'اردو' }
  ];

  /* ------------------------------------------------------------------
   * 1. Symptom dictionary: Urdu script, Roman Urdu, English -> canonical tags
   *    (matched in data.js + app.js normalisation; Latin phrases match whole words,
   *     Urdu phrases match as substrings of normalised text)
   * ------------------------------------------------------------------ */
  DATA.SYMPTOM_PHRASES = [
    { tags: ['fever'], phrases: ['fever', 'temperature', 'temp high', 'hot body', 'bukhar', 'bukhaar', 'bukhar hai', 'bukhaar hai', 'bukhar lag', 'tez bukhar', 'tapish', 'tapish hai', 'tabish', 'jism garam', 'jism garam hai', 'badan garam', 'badan garam hai', 'jism garam lag', 'badan garam lag', 'jism garam lagta', 'badan garam lagta', 'body hot', 'body feels hot', 'body is hot', 'جسم گرم', 'بدن گرم', 'گرم جسم', 'گرمی لگ رہی', 'گرمی محسوس', 'جسم میں گرمی', 'بدن میں گرمی', 'تپش', 'بخار', 'تیز بخار', 'بخار ہے'] },
    /* Context-guarded everyday phrase: 'garam hai' means a hot body ONLY when it is not about water, food, tea, milk or clothes. */
    { tags: ['fever'], phrases: ['garam hai', 'garam hain', 'garam lag raha', 'garam lag rahi'], unless: ['garam pani', 'pani garam', 'garam khana', 'khana garam', 'garam chai', 'chai garam', 'garam doodh', 'doodh garam', 'garam kapre', 'kapre garam', 'garam kapra', 'kapra garam', 'garam lohe', 'lohe garam', 'garam tawa', 'tawa garam', 'گرم پانی', 'پانی گرم', 'گرم کھانا', 'کھانا گرم', 'گرم چائے', 'چائے گرم', 'گرم دودھ', 'دودھ گرم'] },
    { tags: ['fever', 'high_fever'], phrases: ['high fever', 'very high fever', 'bohat tez bukhar', 'bohot tez bukhar', 'شديد بخار', 'بہت تیز بخار', 'بہت زیادہ بخار'] },
    { tags: ['cough'], phrases: ['cough', 'coughing', 'dry cough', 'khansi', 'khansi hai', 'khansi aa rahi', 'khansi ho rahi', 'khansi lag', 'کھانسی', 'کھانسی آ رہی', 'کھانسی ہو رہی'] },
    { tags: ['cold'], phrases: ['cold', 'common cold', 'zukam', 'zukaam', 'nazla', 'zukam hai', 'nazla hai', 'نزلہ', 'زکام', 'نزلہ زکام'] },
    { tags: ['cold', 'runny_nose'], phrases: ['runny nose', 'blocked nose', 'stuffy nose', 'naak band', 'nak band', 'naak beh', 'nak beh', 'naak beh rahi', 'nak beh rahi', 'naak se pani', 'ناک بند', 'ناک بہہ', 'ناک بہہ رہی'] },
    { tags: ['sore_throat'], phrases: ['sore throat', 'throat pain', 'gala kharab', 'gala dard', 'gale mein dard', 'gale me dard', 'gale mein kharash', 'گلے میں درد', 'گلا خراب', 'گلے میں خراش'] },
    { tags: ['body_ache'], phrases: ['body ache', 'body pain', 'muscle pain', 'jism dard', 'badan dard', 'jism mein dard', 'badan mein dard', 'jism dard hai', 'jism dukh', 'badan dukh', 'جسم میں درد', 'بدن درد', 'جسم درد'] },
    { tags: ['chills'], phrases: ['chills', 'shivering', 'thand lag', 'thand lag rahi', 'thand lag raha', 'thand lagna', 'kanpkanpi', 'kanpna', 'jism thanda', 'کانپکپی', 'سردی لگ رہی', 'کپکپی'] },
    { tags: ['chest_pain'], phrases: ['chest pain', 'pain in chest', 'chest tightness', 'seene mein dard', 'seene me dard', 'seene mein jalan', 'sine mein dard', 'chhati mein dard', 'سینے میں درد', 'سینے میں', 'سینہ درد', 'دل میں درد'] },
    { tags: ['breathing_difficulty'], phrases: ['difficulty breathing', 'breathing difficulty', 'shortness of breath', 'short of breath', 'hard to breathe', 'cannot breathe', 'can not breathe', 'trouble breathing', 'saans lene mein mushkil', 'saans lene me mushkil', 'saans mushkil', 'saans phool', 'saans phul', 'sans lene mein mushkil', 'saans nahi aa', 'saans lene mein takleef', 'سانس لینے میں مشکل', 'سانس لینے میں دشواری', 'سانس لینے میں تکلیف', 'سانس مشکل', 'سانس پھول', 'دم گھٹ', 'سانس نہیں آ'] },
    { tags: ['vomiting'], phrases: ['vomiting', 'vomit', 'throwing up', 'threw up', 'ulti', 'ultiyan', 'ultiyan ho rahi', 'ulti aa rahi', 'ulti ho rahi', 'qai', 'الٹی', 'الٹیاں', 'قے'] },
    { tags: ['vomiting', 'continuous_vomiting'], phrases: ['continuous vomiting', 'repeated vomiting', 'cannot keep anything down', 'not able to keep fluids', 'lagatar ultiyan', 'baar baar ultiyan', 'bar bar ultiyan', 'kuch bhi hazam nahi', 'مسلسل الٹیاں', 'بار بار الٹیاں', 'کچھ بھی ہضم نہیں', 'الٹیاں بند نہیں'] },
    { tags: ['bleeding'], phrases: ['nose bleed', 'khoon', 'خون'] },
    { tags: ['bleeding', 'heavy_bleeding'], phrases: ['bleeding', 'blood coming', 'khoon aa', 'khoon beh', 'khoon beh raha', 'khoon aa raha', 'خون آ رہا', 'خون بہہ', 'خون بہہ رہا'] },
    { tags: ['bleeding', 'heavy_bleeding'], phrases: ['heavy bleeding', 'lots of blood', 'bleeding a lot', 'continuous bleeding', 'bleeding will not stop', 'khoon zyada', 'bohat khoon', 'bohot khoon', 'khoon band nahi', 'khoon ruk nahi', 'شدید خون', 'بہت خون', 'خون بند نہیں', 'خون رک نہیں'] },
    { tags: ['diarrhoea'], phrases: ['diarrhoea', 'diarrhea', 'loose motion', 'loose motions', 'watery stool', 'dast', 'dast lag', 'patla pakhana', 'patle pakhane', 'اسہال', 'دست', 'پتلا پاخانہ', 'پتلے پاخانے'] },
    { tags: ['dehydration'], phrases: ['dehydration', 'dry mouth', 'no urine', 'not passing urine', 'munh sookh', 'munh sookh raha', 'zabaan sookh', 'peshab kam', 'پیشاب کم', 'منہ سوکھ', 'پیشاب نہیں'] },
    { tags: ['headache'], phrases: ['headache', 'head pain', 'sar dard', 'sar mein dard', 'sar me dard', 'sir dard', 'sar bhaari', 'sar bhari', 'سردرد', 'سر درد', 'سر میں درد'] },
    { tags: ['headache', 'severe_headache'], phrases: ['severe headache', 'worst headache', 'very bad headache', 'tez sar dard', 'shadeed sar dard', 'شدید سر درد', 'تیز سر درد', 'بہت شدید سر درد'] },
    { tags: ['stomach_pain'], phrases: ['stomach pain', 'stomach ache', 'abdominal pain', 'belly pain', 'tummy ache', 'pait dard', 'pait mein dard', 'pait me dard', 'pait dukh', 'pait dukh raha', 'پیٹ درد', 'پیٹ میں درد', 'پیٹ دکھ رہا'] },
    { tags: ['weakness'], phrases: ['weakness', 'weak', 'tired', 'fatigue', 'no energy', 'kamzori', 'kamzor', 'susti', 'thakan', 'thakan hai', 'thak gaya', 'thak gayi', 'thak chuka', 'taqat nahi', 'کمزوری', 'کمزور', 'سستی', 'تھکن'] },
    { tags: ['dizziness'], phrases: ['dizziness', 'dizzy', 'light headed', 'chakkar', 'chakkar aa', 'chakkar aa raha', 'chakkar aa rahe', 'sar chakrana', 'sar ghoom', 'چکر', 'سر چکرانا', 'سر گھوم رہا'] },
    { tags: ['unconscious'], phrases: ['unconscious', 'fainted', 'fainting', 'passed out', 'not waking up', 'behosh', 'behosh ho', 'hosh nahi', 'بے ہوش', 'ہوش نہیں'] },
    { tags: ['seizure'], phrases: ['fits', 'seizure', 'seizures', 'convulsions', 'convulsion', 'daura', 'dauray', 'dora', 'mirgi', 'دورہ', 'جھٹکے', 'مرگی'] },
    { tags: ['stroke_signs'], phrases: ['face drooping', 'face droop', 'face twisted', 'mouth twisted', 'arm weakness', 'arm numb', 'one side weakness', 'slurred speech', 'speech difficulty', 'cannot speak', 'munh tedha', 'moonh tedha', 'ek taraf kamzori', 'ek side kamzori', 'baat karne mein mushkil', 'baat na nikalna', 'منہ ٹیڑھا', 'چہرہ ٹیڑھا', 'بازو کمزور', 'آدھا جسم سن', 'بات کرنے میں مشکل', 'زبان نہیں چل رہی'] },
    { tags: ['severe_injury'], phrases: ['severe injury', 'serious injury', 'accident', 'road accident', 'fracture', 'broken bone', 'deep cut', 'head injury', 'bari chot', 'shadeed chot', 'haddi toot', 'hadhi toot', 'sar ki chot', 'حادثہ', 'سخت چوٹ', 'شدید چوٹ', 'ہڈی ٹوٹ', 'گہرا زخم', 'سر کی چوٹ'] },
    { tags: ['injury'], phrases: ['injury', 'cut', 'wound', 'bruise', 'chot', 'zakhm', 'زخم', 'چوٹ', 'خراش'] },
    { tags: ['poisoning'], phrases: ['poisoning', 'poison', 'swallowed poison', 'drank poison', 'took poison', 'zeher', 'zahar', 'kisi ne zeher', 'زہر', 'زہر کھا'] },
    { tags: ['suicidal'], phrases: ['suicidal', 'suicide', 'kill myself', 'end my life', 'ending my life', 'take my life', 'want to die', 'harm myself', 'hurt myself', 'self harm', 'khudkushi', 'khud ko khatam', 'khud ko nuqsan', 'apni jaan', 'جان سے ہاتھ', 'خودکشی', 'اپنی جان ختم', 'جان دینا', 'خود کو نقصان'] },
    { tags: ['rash'], phrases: ['rash', 'skin rash', 'itching', 'daane', 'kharish', 'دانے', 'خارش', 'جلد پر دانے'] },
    { tags: ['baby_movement_reduced'], phrases: ['reduced baby movement', 'baby not moving', 'baby moving less', 'less baby movement', 'no baby movement', 'baby ki harkat kam', 'bachay ki harkat kam', 'bacche ki harkat kam', 'bache ki harkat kam', 'bacha harkat kam nahi', 'بچے کی حرکت کم', 'بچے کی حرکت نہیں ہو رہی', 'بچہ حرکت نہیں', 'بچے کی حرکت نہیں'] },
    { tags: ['pregnancy_bleeding'], phrases: ['pregnancy bleeding', 'bleeding in pregnancy', 'bleeding while pregnant', 'hamal mein khoon', 'hamal me khoon', 'pregnancy mein khoon', 'حمل میں خون'] },
    { tags: ['seek_care'], phrases: ['when to see a doctor', 'when to visit doctor', 'when to go hospital', 'kab doctor dikhana', 'kab hospital jana', 'kab hospital jayein', 'کب ڈاکٹر', 'کب ہسپتال'] }
  ];

  /* Pregnancy mention in free text (used when the pregnant toggle is not set) */
  DATA.PREGNANCY_PHRASES = ['pregnant', 'pregnancy', 'expecting baby', 'hamal', 'hamal hai', 'pregnancy hai', 'حمل', 'حاملہ', 'پریگننٹ'];

  /* Short labels for tags, used in the agent trace */
  DATA.TAG_LABELS = {
    fever: { en: 'fever', rm: 'bukhar', ur: 'بخار' },
    high_fever: { en: 'high fever', rm: 'tez bukhar', ur: 'تیز بخار' },
    cough: { en: 'cough', rm: 'khansi', ur: 'کھانسی' },
    cold: { en: 'cold', rm: 'zukam/nazla', ur: 'نزلہ زکام' },
    runny_nose: { en: 'blocked or runny nose', rm: 'naak band', ur: 'ناک بند' },
    sore_throat: { en: 'sore throat', rm: 'gala kharab', ur: 'گلے میں درد' },
    body_ache: { en: 'body ache', rm: 'jism dard', ur: 'جسم میں درد' },
    chills: { en: 'chills', rm: 'thand lagna', ur: 'سردی لگنا' },
    chest_pain: { en: 'chest pain', rm: 'seene mein dard', ur: 'سینے میں درد' },
    breathing_difficulty: { en: 'breathing difficulty', rm: 'saans lene mein mushkil', ur: 'سانس لینے میں مشکل' },
    vomiting: { en: 'vomiting', rm: 'ultiyan', ur: 'الٹیاں' },
    continuous_vomiting: { en: 'continuous vomiting', rm: 'lagatar ultiyan', ur: 'مسلسل الٹیاں' },
    bleeding: { en: 'bleeding', rm: 'khoon behna', ur: 'خون بہنا' },
    heavy_bleeding: { en: 'heavy bleeding', rm: 'bohat khoon', ur: 'بہت خون' },
    diarrhoea: { en: 'loose motions', rm: 'dast', ur: 'دست' },
    dehydration: { en: 'signs of low water', rm: 'pani ki kami', ur: 'پانی کی کمی' },
    headache: { en: 'headache', rm: 'sar dard', ur: 'سر درد' },
    severe_headache: { en: 'severe headache', rm: 'shadeed sar dard', ur: 'شدید سر درد' },
    stomach_pain: { en: 'stomach pain', rm: 'pait dard', ur: 'پیٹ درد' },
    weakness: { en: 'weakness', rm: 'kamzori', ur: 'کمزوری' },
    dizziness: { en: 'dizziness', rm: 'chakkar', ur: 'چکر' },
    unconscious: { en: 'unconscious', rm: 'behosh', ur: 'بے ہوش' },
    seizure: { en: 'fits', rm: 'daura', ur: 'دورہ' },
    stroke_signs: { en: 'face or arm weakness, speech difficulty', rm: 'munh tedha ya baat na nikalna', ur: 'منہ ٹیڑھا یا بات نہ نکلنا' },
    severe_injury: { en: 'severe injury', rm: 'bari chot', ur: 'سخت چوٹ' },
    injury: { en: 'injury', rm: 'chot', ur: 'چوٹ' },
    poisoning: { en: 'poisoning', rm: 'zeher', ur: 'زہر' },
    suicidal: { en: 'thoughts of self-harm', rm: 'khud ko nuqsan pahunchane ke khayal', ur: 'خود کو نقصان پہنچانے کے خیال' },
    rash: { en: 'skin rash', rm: 'daane/kharish', ur: 'دانے یا خارش' },
    baby_movement_reduced: { en: 'reduced baby movement', rm: 'bachay ki harkat kam', ur: 'بچے کی حرکت کم' },
    pregnancy_bleeding: { en: 'bleeding in pregnancy', rm: 'hamal mein khoon', ur: 'حمل میں خون' },
    seek_care: { en: 'when to seek care', rm: 'kab ilaaj lena', ur: 'کب علاج لینا' }
  };

  /* ------------------------------------------------------------------
   * 2. Emergency Override Agent rules (deterministic, never model based)
   * ------------------------------------------------------------------ */
  DATA.RED_RULES = [
    { id: 'chest_pain', tags: ['chest_pain'], reason: { en: 'Chest pain can be a warning sign of a life-threatening emergency.', rm: 'Seene ka dard kisi khatarnak emergency ki nishani ho sakta hai.', ur: 'سینے کا درد کسی خطرناک ایمرجنسی کی علامت ہو سکتا ہے۔' } },
    { id: 'breathing_difficulty', tags: ['breathing_difficulty'], reason: { en: 'Difficulty breathing needs emergency care right now.', rm: 'Saans lene mein mushkil emergency ilaaj ki mohtaj hai.', ur: 'سانس لینے میں مشکل ایمرجنسی علاج کی محتاج ہے۔' } },
    { id: 'heavy_bleeding', tags: ['heavy_bleeding'], reason: { en: 'Heavy or continuous bleeding can be life-threatening.', rm: 'Bohat zyada ya rukne na wala khoon jaan ke liye khatarnak ho sakta hai.', ur: 'بہت زیادہ یا نہ رکنے والا خون جان کے لیے خطرناک ہو سکتا ہے۔' } },
    { id: 'continuous_vomiting', tags: ['continuous_vomiting'], reason: { en: 'Continuous vomiting can quickly make the body dangerously weak.', rm: 'Lagatar ultiyan jald hi jism ko bohat kamzor kar sakti hain.', ur: 'مسلسل الٹیاں جلد ہی جسم کو بہت کمزور کر سکتی ہیں۔' } },
    { id: 'unconscious', tags: ['unconscious'], reason: { en: 'A person who has fainted or is unconscious needs emergency care at once.', rm: 'Behosh shakhs ko foran emergency ilaaj chahiye.', ur: 'بے ہوش شخص کو فوراً ایمرجنسی علاج چاہیے۔' } },
    { id: 'seizure', tags: ['seizure'], reason: { en: 'Fits or jerking (daura) need emergency care at once.', rm: 'Daura ya jhatke foran emergency ilaaj ki zaroorat rakhte hain.', ur: 'دورہ یا جھٹکے فوراً ایمرجنسی علاج کی ضرورت رکھتے ہیں۔' } },
    { id: 'stroke_signs', tags: ['stroke_signs'], reason: { en: 'Face drooping, arm weakness, or speech difficulty can be a sign of a serious brain emergency.', rm: 'Munh tedha hona, bazoo kamzor hona ya baat na nikalna dimagh ki khatarnak emergency ki nishani ho sakti hai.', ur: 'منہ ٹیڑھا ہونا، بازو کمزور ہونا یا بات نہ نکلنا دماغ کی خطرناک ایمرجنسی کی علامت ہو سکتی ہے۔' } },
    { id: 'severe_injury', tags: ['severe_injury'], reason: { en: 'A severe injury needs emergency hospital care right away.', rm: 'Bari chot ko foran hospital emergency ilaaj chahiye.', ur: 'سخت چوٹ کو فوراً ہسپتال ایمرجنسی علاج چاہیے۔' } },
    { id: 'poisoning', tags: ['poisoning'], reason: { en: 'Swallowing poison or a harmful substance is an emergency.', rm: 'Zeher ya koi nuqsan deh cheez nigalna emergency hai.', ur: 'زہر یا کوئی نقصان دہ چیز نگلنا ایمرجنسی ہے۔' } },
    { id: 'suicidal', tags: ['suicidal'], reason: { en: 'Thoughts of ending your life need immediate help. You are not alone.', rm: 'Jaan dene ke khayal par foran madad chahiye. Aap akelay nahi hain.', ur: 'جان دینے کے خیال پر فوراً مدد چاہیے۔ آپ اکیلے نہیں ہیں۔' } },
    { id: 'baby_movement_reduced', tags: ['baby_movement_reduced'], reason: { en: 'Less or no baby movement in pregnancy needs emergency care now.', rm: 'Hamal mein bachay ki harkat kam hona emergency ilaaj ki mohtaj hai.', ur: 'حمل میں بچے کی حرکت کم ہونا ایمرجنسی علاج کا محتاج ہے۔' } },
    { id: 'pregnancy_bleeding', tags: ['pregnancy_bleeding'], reason: { en: 'Bleeding during pregnancy is an emergency.', rm: 'Hamal mein khoon behna emergency hai.', ur: 'حمل میں خون بہنا ایمرجنسی ہے۔' } },
    { id: 'pregnant_bleeding_or_headache', tags: ['bleeding', 'severe_headache'], pregnantOnly: true, reason: { en: 'Bleeding or a severe headache during pregnancy is an emergency.', rm: 'Hamal mein khoon behna ya shadeed sar dard emergency hai.', ur: 'حمل میں خون بہنا یا شدید سر درد ایمرجنسی ہے۔' } }
  ];
  DATA.RED_GENERIC_REASON = { en: 'Emergency warning signs were found.', rm: 'Emergency ki nishaniyan mili hain.', ur: 'ایمرجنسی کی علامات مل گئی ہیں۔' };

  window.HB_DATA = DATA;
})();

/* ------------------------------------------------------------------
 * 3. Local guideline knowledge base (RAG passages). 21 passages.
 *    Each: id, tags, risk, optional who (child/pregnant), title, text, extra, source
 *    Only safe home care, watch-for and return advice - no medicine names, no dosages.
 * ------------------------------------------------------------------ */
(function () {
  'use strict';
  var DATA = window.HB_DATA;

  DATA.SRC = {
    whoHome: { en: 'WHO home care guidance', rm: 'WHO home care guidance', ur: 'عالمی ادارہ صحت کی گھریلو دیکھ بھال ہدایت' },
    whoEmerg: { en: 'WHO emergency care guidance', rm: 'WHO emergency care guidance', ur: 'عالمی ادارہ صحت کی ایمرجنسی ہدایت' },
    pak: { en: 'Government of Pakistan health guidance', rm: 'Government of Pakistan health guidance', ur: 'حکومت پاکستان کی صحت ہدایت' },
    pakPreg: { en: 'Government of Pakistan health guidance - pregnancy warning signs', rm: 'Government of Pakistan health guidance - pregnancy warning signs', ur: 'حکومت پاکستان کی صحت ہدایت - حمل کی خطرناک علامات' }
  };
  var SRC_WHO_HOME = DATA.SRC.whoHome;
  var SRC_WHO_EMERG = DATA.SRC.whoEmerg;
  var SRC_PAK = DATA.SRC.pak;
  var SRC_PAK_PREG = DATA.SRC.pakPreg;

  DATA.GUIDELINES = [
    {
      id: 'fever', tags: ['fever', 'high_fever', 'body_ache', 'chills'], risk: 'green',
      title: { en: 'Fever care', rm: 'Bukhar ka khayal', ur: 'بخار کا خیال' },
      text: {
        en: 'Rest at home, drink clean water or fluids often in small sips, wear light clothes, and eat light fresh food when hungry. Check the fever again after some time and watch for the warning signs below.',
        rm: 'Ghar par aaram karein, saaf pani ya tarseel thore thore ghoont mein baar baar piyein, halke kapre pehnein, aur bhook lage to halka taza khana khayein. Kuch der baad bukhar dobara check karein aur neeche di gayi khatarnak nishaniyon par nazar rakhein.',
        ur: 'گھر پر آرام کریں، صاف پانی یا مشروبات تھوڑے تھوڑے گھونٹ میں بار بار پئیں، ہلکے کپڑے پہنیں، اور بھوک لگے تو ہلکا تازہ کھانا کھائیں۔ کچھ دیر بعد بخار دوبارہ چیک کریں اور نیچے دی گئی خطرناک علامات پر نظر رکھیں۔'
      },
      extra: {
        en: 'A cool, damp cloth on the forehead can give comfort.',
        rm: 'Thanda geela kapra maathe par rakhna araam deta hai.',
        ur: 'ٹھنڈا گیلا کپڑا ماتھے پر رکھنا آرام دیتا ہے۔'
      },
      source: SRC_WHO_HOME
    },
    {
      id: 'cough_cold', tags: ['cough', 'cold', 'runny_nose', 'sore_throat'], risk: 'green',
      title: { en: 'Cough and cold care', rm: 'Khansi aur zukam ka khayal', ur: 'کھانسی اور نزلہ زکام کا خیال' },
      text: {
        en: 'Rest, drink warm clean fluids in small sips, and take steam if it feels comfortable. Wash hands often so it does not spread at home. Eat light fresh food and keep the nose and mouth covered while coughing.',
        rm: 'Aaram karein, garam saaf tarseel thore thore piyein, aur agar araam mile to bhaap lein. Haath bar bar dhoyein taake ghar mein na phaile. Halka taza khana khayein aur khanste waqt naak aur munh dhakein.',
        ur: 'آرام کریں، گرم صاف مشروبات تھوڑے تھوڑے پئیں، اور اگر آرام ملے تو بھاپ لیں۔ ہاتھ بار بار دھوئیں تاکہ گھر میں نہ پھیلے۔ ہلکا تازہ کھانا کھائیں اور کھانستے وقت ناک اور منہ ڈھکیں۔'
      },
      extra: {
        en: 'If the cough lasts more than 3 days, or breathing becomes fast or hard, visit the BHU or RHC.',
        rm: 'Agar khansi 3 din se zyada rahe, ya saans tez ya mushkil ho jaye, to BHU ya RHC jayein.',
        ur: 'اگر کھانسی 3 دن سے زیادہ رہے، یا سانس تیز یا مشکل ہو جائے، تو BHU یا RHC جائیں۔'
      },
      source: SRC_WHO_HOME
    },
    {
      id: 'diarrhoea', tags: ['diarrhoea', 'dehydration'], risk: 'yellow',
      title: { en: 'Loose motions care', rm: 'Dast ka khayal', ur: 'دست کا خیال' },
      text: {
        en: 'Keep giving clean water or fluids in small sips again and again so the body does not lose too much water. Continue light fresh food. Wash hands with soap after using the toilet and keep drinking water covered.',
        rm: 'Saaf pani ya tarseel thore thore ghoont mein baar baar pite rahein taake jism se pani zyada na nikle. Halka taza khana khate rahein. Bait-ul-khala ke baad sabun se haath dhoyein aur peene ka pani dhak kar rakhein.',
        ur: 'صاف پانی یا مشروبات تھوڑے تھوڑے گھونٹ میں بار بار پیتے رہیں تاکہ جسم سے پانی زیادہ نہ نکلے۔ ہلکا تازہ کھانا کھاتے رہیں۔ بیت الخلا کے بعد صابن سے ہاتھ دھوئیں اور پینے کا پانی ڈھک کر رکھیں۔'
      },
      extra: {
        en: 'Dry mouth, very little urine, or no tears when a child cries are signs of low water and need a BHU visit today.',
        rm: 'Munh sookhna, peshab bohat kam aana, ya bache ke rone par aansu na aana pani ki kami ki nishani hai; aaj hi BHU jayein.',
        ur: 'منہ سوکھنا، پیشاب بہت کم آنا، یا بچے کے رونے پر آنسو نہ آنا پانی کی کمی کی علامت ہے؛ آج ہی BHU جائیں۔'
      },
      source: SRC_WHO_HOME
    },
    {
      id: 'vomiting', tags: ['vomiting', 'dehydration'], risk: 'yellow',
      title: { en: 'Vomiting care', rm: 'Ultiyon ka khayal', ur: 'الٹیوں کا خیال' },
      text: {
        en: 'Give small sips of clean water or fluids every few minutes instead of a full glass at once. Rest and avoid heavy or oily food. Wash hands with soap after vomiting.',
        rm: 'Har thodi der baad saaf pani ya tarseel ke chhote chhote ghoont dein, ek hi baar mein poora glass nahi. Aaram karein aur bhari ya chiknai wala khana na khayein. Ulti ke baad sabun se haath dhoyein.',
        ur: 'ہر تھوڑی دیر بعد صاف پانی یا مشروبات کے چھوٹے چھوٹے گھونٹ دیں، ایک ہی بار میں پورا گلاس نہیں۔ آرام کریں اور بھاری یا چکنائی والا کھانا نہ کھائیں۔ الٹی کے بعد صابن سے ہاتھ دھوئیں۔'
      },
      extra: {
        en: 'If nothing stays down, vomiting is continuous, or the person looks very weak, go to a BHU or RHC right away.',
        rm: 'Agar kuch bhi andar na ruke, ultiyan lagatar hon, ya shakhs bohat kamzor lage, to foran BHU ya RHC jayein.',
        ur: 'اگر کچھ بھی اندر نہ رکے، الٹیاں مسلسل ہوں، یا شخص بہت کمزور لگے، تو فوراً BHU یا RHC جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'headache', tags: ['headache', 'severe_headache'], risk: 'green',
      title: { en: 'Headache care', rm: 'Sar dard ka khayal', ur: 'سر درد کا خیال' },
      text: {
        en: 'Rest in a quiet, dim room, drink enough clean water, and eat on time. Take a short break from mobile screens. Do not skip meals or sleep late.',
        rm: 'Pur-sukoon andhere kamre mein aaram karein, kaafi saaf pani piyein aur waqt par khana khayein. Mobile screen se thoda break lein. Khana na chhorein aur raat ko der tak na jagein.',
        ur: 'پرسکون اندھیرے کمرے میں آرام کریں، کافی صاف پانی پئیں اور وقت پر کھانا کھائیں۔ موبائل اسکرین سے تھوڑا وقفہ لیں۔ کھانا نہ چھوڑیں اور رات کو دیر تک نہ جاگیں۔'
      },
      extra: {
        en: 'If the headache is very severe, comes with fever and a stiff neck, or does not improve in a day, visit the BHU or RHC.',
        rm: 'Agar sar dard bohat shadeed ho, bukhar aur gardan akarne ke sath ho, ya ek din mein behtar na ho, to BHU ya RHC jayein.',
        ur: 'اگر سر درد بہت شدید ہو، بخار اور گردن اکڑنے کے ساتھ ہو، یا ایک دن میں بہتر نہ ہو، تو BHU یا RHC جائیں۔'
      },
      source: SRC_WHO_HOME
    },
    {
      id: 'stomach_pain', tags: ['stomach_pain'], risk: 'yellow',
      title: { en: 'Stomach pain care', rm: 'Pait dard ka khayal', ur: 'پیٹ درد کا خیال' },
      text: {
        en: 'Rest, sip clean water, and eat very light food. Do not take medicine on your own. Visit a BHU or RHC today for a check-up.',
        rm: 'Aaram karein, saaf pani ke chhote ghoont lein aur bohat halka khana khayein. Apne aap koi dawai na lein. Aaj hi check-up ke liye BHU ya RHC jayein.',
        ur: 'آرام کریں، صاف پانی کے چھوٹے گھونٹ لیں اور بہت ہلکا کھانا کھائیں۔ اپنے آپ کوئی دوا نہ لیں۔ آج ہی معائنے کے لیے BHU یا RHC جائیں۔'
      },
      extra: {
        en: 'Go at once if the pain gets much worse, the stomach becomes hard, or there is vomiting with blood.',
        rm: 'Agar dard bohat barh jaye, pait sakht ho jaye, ya ulti mein khoon aaye, to foran jayein.',
        ur: 'اگر درد بہت بڑھ جائے، پیٹ سخت ہو جائے، یا الٹی میں خون آئے، تو فوراً جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'weakness', tags: ['weakness', 'dizziness'], risk: 'yellow',
      title: { en: 'Weakness and dizziness care', rm: 'Kamzori aur chakkar ka khayal', ur: 'کمزوری اور چکر کا خیال' },
      text: {
        en: 'Rest, drink clean water and fluids often, and eat light food or fruit if available. Get up slowly from bed. Visit a BHU or RHC today for a check-up.',
        rm: 'Aaram karein, saaf pani aur tarseel baar baar piyein, aur halka khana ya phal jo mile khayein. Bistar se ahista ahista uthein. Aaj hi check-up ke liye BHU ya RHC jayein.',
        ur: 'آرام کریں، صاف پانی اور مشروبات بار بار پئیں، اور ہلکا کھانا یا پھل جو ملے کھائیں۔ بستر سے آہستہ آہستہ اٹھیں۔ آج ہی معائنے کے لیے BHU یا RHC جائیں۔'
      },
      extra: {
        en: 'Go at once if the person faints, has chest pain, or cannot stand.',
        rm: 'Agar shakhs behosh ho jaye, seene mein dard ho, ya khara na ho sake, to foran jayein.',
        ur: 'اگر شخص بے ہوش ہو جائے، سینے میں درد ہو، یا کھڑا نہ ہو سکے، تو فوراً جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'child_fever', tags: ['fever', 'high_fever', 'cough', 'diarrhoea', 'vomiting'], risk: 'yellow', who: 'child',
      title: { en: 'Fever in a child', rm: 'Bache ka bukhar', ur: 'بچے کا بخار' },
      text: {
        en: 'Keep the child at home, give small sips of clean water or fluids often, put on light clothes, and check the temperature again after some time. A child can become weak quickly, so visit the BHU or RHC today.',
        rm: 'Bache ko ghar par rakhein, saaf pani ya tarseel ke chhote ghoont baar baar dein, halke kapre pehnayein, aur kuch der baad temperature dobara check karein. Bacha jaldi kamzor ho sakta hai, is liye aaj hi BHU ya RHC jayein.',
        ur: 'بچے کو گھر پر رکھیں، صاف پانی یا مشروبات کے چھوٹے گھونٹ بار بار دیں، ہلکے کپڑے پہنائیں، اور کچھ دیر بعد درجہ حرارت دوبارہ چیک کریں۔ بچہ جلدی کمزور ہو سکتا ہے، اس لیے آج ہی BHU یا RHC جائیں۔'
      },
      extra: {
        en: 'Go at once if the child refuses to drink, vomits everything, has fits, breathes fast, or is very sleepy and hard to wake.',
        rm: 'Agar bacha peene se inkar kare, sab kuch ulti kar de, daura pare, saans tez ho, ya bohat neend mein ho aur jaldi na jage, to foran jayein.',
        ur: 'اگر بچہ پینے سے انکار کرے، سب کچھ الٹی کر دے، دورہ پڑے، سانس تیز ہو، یا بہت نیند میں ہو اور جلدی نہ جاگے، تو فوراً جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'pregnancy_warning', tags: ['fever', 'vomiting', 'headache', 'weakness', 'diarrhoea', 'stomach_pain', 'dizziness'], risk: 'yellow', who: 'pregnant',
      title: { en: 'Warning signs in pregnancy', rm: 'Hamal mein khatarnak nishaniyan', ur: 'حمل میں خطرناک علامات' },
      text: {
        en: 'During pregnancy, do not wait at home with these symptoms: visit the BHU or RHC today for a check-up. Keep eating light fresh food and drinking clean fluids.',
        rm: 'Hamal ke doran in alamaat ke sath ghar par intezar na karein: aaj hi check-up ke liye BHU ya RHC jayein. Halka taza khana khate rahein aur saaf tarseel pite rahein.',
        ur: 'حمل کے دوران ان علامات کے ساتھ گھر پر انتظار نہ کریں: آج ہی معائنے کے لیے BHU یا RHC جائیں۔ ہلکا تازہ کھانا کھاتے رہیں اور صاف مشروبات پیتے رہیں۔'
      },
      extra: {
        en: 'Go to a THQ or DHQ hospital at once if there is bleeding, a severe headache, blurred vision, or less baby movement.',
        rm: 'Agar khoon aaye, shadeed sar dard ho, nazar dhundli ho, ya bache ki harkat kam ho, to foran THQ ya DHQ hospital jayein.',
        ur: 'اگر خون آئے، شدید سر درد ہو، نظر دھندلی ہو، یا بچے کی حرکت کم ہو، تو فوراً THQ یا DHQ ہسپتال جائیں۔'
      },
      source: SRC_PAK_PREG
    },
    {
      id: 'skin_rash', tags: ['rash'], risk: 'green',
      title: { en: 'Skin rash care', rm: 'Daane aur kharish ka khayal', ur: 'دانے اور خارش کا خیال' },
      text: {
        en: 'Keep the skin clean and dry, wash with clean water, do not scratch, and wear loose cotton clothes. Change clothes daily and dry them in sunlight.',
        rm: 'Jild ko saaf aur khushk rakhein, saaf pani se dhoyein, khujlayein nahi, aur dheele cotton ke kapre pehnein. Kapre roz badlein aur dhoop mein sukha lein.',
        ur: 'جلد کو صاف اور خشک رکھیں، صاف پانی سے دھوئیں، کھجائیں نہیں، اور ڈھیلے سوتی کپڑے پہنیں۔ کپڑے روز بدلیں اور دھوپ میں سکھا لیں۔'
      },
      extra: {
        en: 'Visit the BHU or RHC if the rash spreads, has pus, or comes with fever.',
        rm: 'Agar daane phail jayein, peep aaye, ya bukhar bhi ho, to BHU ya RHC jayein.',
        ur: 'اگر دانے پھیل جائیں، پیپ آئے، یا بخار بھی ہو، تو BHU یا RHC جائیں۔'
      },
      source: SRC_WHO_HOME
    },
    {
      id: 'minor_injury', tags: ['injury'], risk: 'green',
      title: { en: 'Small injury care', rm: 'Chhoti chot ka khayal', ur: 'چھوٹی چوٹ کا خیال' },
      text: {
        en: 'Wash the area with clean water, press a clean cloth on it if it bleeds slightly, and keep it clean and covered. Do not put anything from home on the wound.',
        rm: 'Jagah ko saaf pani se dhoyein, agar halka khoon aaye to saaf kapre se dabayein, aur ise saaf aur dhaka rakhein. Zakhm par ghar ki koi cheez na lagayein.',
        ur: 'جگہ کو صاف پانی سے دھوئیں، اگر ہلکا خون آئے تو صاف کپڑے سے دبائیں، اور اسے صاف اور ڈھکا رکھیں۔ زخم پر گھر کی کوئی چیز نہ لگائیں۔'
      },
      extra: {
        en: 'Visit the BHU or RHC today if the wound is deep, dirty, or does not stop bleeding.',
        rm: 'Agar zakhm gehra ho, ganda ho, ya khoon band na ho, to aaj hi BHU ya RHC jayein.',
        ur: 'اگر زخم گہرا ہو، گندا ہو، یا خون بند نہ ہو، تو آج ہی BHU یا RHC جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'bleeding', tags: ['bleeding'], risk: 'yellow',
      title: { en: 'Bleeding care', rm: 'Khoon behne ka khayal', ur: 'خون بہنے کا خیال' },
      text: {
        en: 'Press a clean cloth firmly on the bleeding area and keep it raised if possible. Do not remove the cloth again and again. Visit a BHU or RHC today.',
        rm: 'Khoon aa raha ho to saaf kapre ko us jagah par mazbooti se dabayein aur ho sake to hissa upar rakhein. Kapre ko baar baar na hatayein. Aaj hi BHU ya RHC jayein.',
        ur: 'خون آ رہا ہو تو صاف کپڑے کو اس جگہ پر مضبوطی سے دبائیں اور ہو سکے تو حصہ اوپر رکھیں۔ کپڑے کو بار بار نہ ہٹائیں۔ آج ہی BHU یا RHC جائیں۔'
      },
      extra: {
        en: 'If bleeding is heavy or does not stop, or the person is pregnant, this is an emergency: call 1122.',
        rm: 'Agar khoon bohat zyada ho ya band na ho, ya shakhs hamal se ho, to ye emergency hai: 1122 par call karein.',
        ur: 'اگر خون بہت زیادہ ہو یا بند نہ ہو، یا شخص حاملہ ہو، تو یہ ایمرجنسی ہے: 1122 پر کال کریں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'when_to_seek_care', tags: ['seek_care'], risk: 'yellow',
      title: { en: 'When to seek care', rm: 'Kab ilaaj lena chahiye', ur: 'کب علاج لینا چاہیے' },
      text: {
        en: 'Go to the BHU or RHC today if fever lasts 3 days or more, loose motions or vomiting do not stop, the person cannot eat or drink, or someone is very weak.',
        rm: 'Agar bukhar 3 din ya zyada rahe, dast ya ultiyan band na hon, shakhs khana ya pani na le sake, ya koi bohat kamzor ho, to aaj hi BHU ya RHC jayein.',
        ur: 'اگر بخار 3 دن یا زیادہ رہے، دست یا الٹیاں بند نہ ہوں، شخص کھانا یا پانی نہ لے سکے، یا کوئی بہت کمزور ہو، تو آج ہی BHU یا RHC جائیں۔'
      },
      extra: {
        en: 'In an emergency - chest pain, difficulty breathing, bleeding, fits, unconscious, or a pregnant woman with bleeding or severe headache - call 1122 or go to the nearest THQ or DHQ hospital at once.',
        rm: 'Emergency mein - seene mein dard, saans mein mushkil, khoon, daura, behoshi, ya hamal mein khoon ya shadeed sar dard - 1122 par call karein ya foran qareebi THQ ya DHQ hospital jayein.',
        ur: 'ایمرجنسی میں - سینے میں درد، سانس میں مشکل، خون، دورہ، بے ہوشی، یا حمل میں خون یا شدید سر درد - 1122 پر کال کریں یا فوراً قریبی THQ یا DHQ ہسپتال جائیں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'chest_pain', tags: ['chest_pain'], risk: 'red',
      title: { en: 'Chest pain - emergency', rm: 'Seene ka dard - emergency', ur: 'سینے کا درد - ایمرجنسی' },
      text: {
        en: 'Chest pain is an emergency warning sign. Call 1122 now and go to the nearest THQ or DHQ hospital. Do not wait at home and do not drive yourself.',
        rm: 'Seene ka dard emergency ki nishani hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Ghar par intezar na karein aur khud gaari na chalayein.',
        ur: 'سینے کا درد ایمرجنسی کی علامت ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ گھر پر انتظار نہ کریں اور خود گاڑی نہ چلائیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'breathing_difficulty', tags: ['breathing_difficulty'], risk: 'red',
      title: { en: 'Difficulty breathing - emergency', rm: 'Saans ki mushkil - emergency', ur: 'سانس کی مشکل - ایمرجنسی' },
      text: {
        en: 'Difficulty breathing is an emergency warning sign. Call 1122 now and go to the nearest THQ or DHQ hospital. Keep the person sitting upright and calm, and do not wait to see if it gets better.',
        rm: 'Saans lene mein mushkil emergency ki nishani hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Mareez ko seedha bithayein aur pur-sukoon rakhein, aur behtar hone ka intezar na karein.',
        ur: 'سانس لینے میں مشکل ایمرجنسی کی علامت ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ مریض کو سیدھا بٹھائیں اور پرسکون رکھیں، اور بہتر ہونے کا انتظار نہ کریں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'severe_injury', tags: ['severe_injury'], risk: 'red',
      title: { en: 'Severe injury - emergency', rm: 'Bari chot - emergency', ur: 'سخت چوٹ - ایمرجنسی' },
      text: {
        en: 'A severe injury is an emergency. Call 1122 now and go to the nearest THQ or DHQ hospital. Press a clean cloth on any bleeding area and keep the injured part still.',
        rm: 'Bari chot emergency hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Khoon wali jagah par saaf kapra dabayein aur chot wale hisse ko hilne na dein.',
        ur: 'سخت چوٹ ایمرجنسی ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ خون والی جگہ پر صاف کپڑا دبائیں اور چوٹ والے حصے کو ہلنے نہ دیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'heavy_bleeding', tags: ['heavy_bleeding'], risk: 'red',
      title: { en: 'Heavy bleeding - emergency', rm: 'Bohat khoon - emergency', ur: 'بہت خون - ایمرجنسی' },
      text: {
        en: 'Heavy or continuous bleeding is an emergency warning sign. Call 1122 now and go to the nearest THQ or DHQ hospital. Press a clean cloth firmly on the bleeding area and do not wait.',
        rm: 'Bohat zyada ya rukne na wala khoon emergency ki nishani hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Khoon wali jagah par saaf kapra mazbooti se dabayein aur intezar na karein.',
        ur: 'بہت زیادہ یا نہ رکنے والا خون ایمرجنسی کی علامت ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ خون والی جگہ پر صاف کپڑا مضبوطی سے دبائیں اور انتظار نہ کریں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'continuous_vomiting', tags: ['continuous_vomiting'], risk: 'red',
      title: { en: 'Continuous vomiting - emergency', rm: 'Lagatar ultiyan - emergency', ur: 'مسلسل الٹیاں - ایمرجنسی' },
      text: {
        en: 'Continuous vomiting is an emergency warning sign. Call 1122 now and go to the nearest THQ or DHQ hospital. Do not wait to see if it stops.',
        rm: 'Lagatar ultiyan emergency ki nishani hain. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Rukne ka intezar na karein.',
        ur: 'مسلسل الٹیاں ایمرجنسی کی علامت ہیں۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ رکنے کا انتظار نہ کریں۔'
      },
      source: SRC_PAK
    },
    {
      id: 'poisoning', tags: ['poisoning'], risk: 'red',
      title: { en: 'Poisoning - emergency', rm: 'Zeher - emergency', ur: 'زہر - ایمرجنسی' },
      text: {
        en: 'Swallowing poison or a harmful substance is an emergency. Call 1122 now and go to the nearest THQ or DHQ hospital. Take the container or packet with you if it is safe, and do not force vomiting.',
        rm: 'Zeher ya nuqsan deh cheez nigalna emergency hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Ho sake to dibba ya packet sath le jayein, aur zor se ulti na karwayein.',
        ur: 'زہر یا نقصان دہ چیز نگلنا ایمرجنسی ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ ہو سکے تو ڈبہ یا پیکٹ ساتھ لے جائیں، اور زور سے الٹی نہ کروائیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'fits_unconscious', tags: ['seizure', 'unconscious'], risk: 'red',
      title: { en: 'Fits or unconscious - emergency', rm: 'Daura ya behoshi - emergency', ur: 'دورہ یا بے ہوشی - ایمرجنسی' },
      text: {
        en: 'Fits or being unconscious is an emergency. Call 1122 now and go to the nearest THQ or DHQ hospital. Move hard objects away, lay the person on their side, and do not put anything in their mouth.',
        rm: 'Daura ya behoshi emergency hai. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Sakht cheezein door karein, mareez ko karwat par litayein, aur munh mein kuch na dein.',
        ur: 'دورہ یا بے ہوشی ایمرجنسی ہے۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ سخت چیزیں دور کریں، مریض کو کروٹ پر لٹائیں، اور منہ میں کچھ نہ دیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'stroke_signs', tags: ['stroke_signs'], risk: 'red',
      title: { en: 'Face, arm or speech warning - emergency', rm: 'Munh, bazoo ya baat ki warning - emergency', ur: 'منہ، بازو یا بولنے کی علامت - ایمرجنسی' },
      text: {
        en: 'Face drooping, arm weakness, or speech difficulty is a brain emergency warning sign. Call 1122 now and go to the nearest THQ or DHQ hospital without waiting.',
        rm: 'Munh tedha hona, bazoo kamzor hona ya baat na nikalna dimagh ki emergency ki nishani hai. Abhi 1122 par call karein aur baghair intezar qareebi THQ ya DHQ hospital jayein.',
        ur: 'منہ ٹیڑھا ہونا، بازو کمزور ہونا یا بات نہ نکلنا دماغ کی ایمرجنسی کی علامت ہے۔ ابھی 1122 پر کال کریں اور بغیر انتظار قریبی THQ یا DHQ ہسپتال جائیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'mental_health', tags: ['suicidal'], risk: 'red',
      title: { en: 'Self-harm thoughts - emergency', rm: 'Jaan dene ke khayal - emergency', ur: 'جان دینے کے خیال - ایمرجنسی' },
      text: {
        en: 'Thoughts of ending your life are an emergency. Call 1122 or go to the nearest THQ or DHQ hospital right now, and stay with someone you trust. You are not alone.',
        rm: 'Jaan dene ke khayal emergency hain. Abhi 1122 par call karein ya qareebi THQ ya DHQ hospital jayein, aur kisi qareebi bharose mand ke sath rahein. Aap akelay nahi hain.',
        ur: 'جان دینے کے خیال ایمرجنسی ہیں۔ ابھی 1122 پر کال کریں یا قریبی THQ یا DHQ ہسپتال جائیں، اور کسی قریبی قابلِ اعتماد شخص کے ساتھ رہیں۔ آپ اکیلے نہیں ہیں۔'
      },
      source: SRC_WHO_EMERG
    },
    {
      id: 'pregnancy_emergency', tags: ['pregnancy_bleeding', 'baby_movement_reduced', 'severe_headache', 'bleeding'], risk: 'red', who: 'pregnant',
      title: { en: 'Pregnancy emergency', rm: 'Hamal ki emergency', ur: 'حمل کی ایمرجنسی' },
      text: {
        en: 'Bleeding, a severe headache, or less baby movement during pregnancy is an emergency. Call 1122 now and go straight to the nearest THQ or DHQ hospital with an attendant.',
        rm: 'Hamal mein khoon, shadeed sar dard, ya bache ki harkat kam hona emergency hai. Abhi 1122 par call karein aur sath wale ke sath seedha qareebi THQ ya DHQ hospital jayein.',
        ur: 'حمل میں خون، شدید سر درد، یا بچے کی حرکت کم ہونا ایمرجنسی ہے۔ ابھی 1122 پر کال کریں اور ساتھ والے کے ساتھ سیدھا قریبی THQ یا DHQ ہسپتال جائیں۔'
      },
      source: SRC_PAK_PREG
    }
  ];
})();

/* ------------------------------------------------------------------
 * 4. Demo city coordinates. Per-area demo facilities (BHU, RHC, THQ/DHQ) live in DATA.AREAS below.
 * ------------------------------------------------------------------ */
(function () {
  'use strict';
  var DATA = window.HB_DATA;

  /* Demo city coordinates (approximate city centres, for centring the map only). */
  DATA.CITIES = [
    { id: 'faisalabad', name: { en: 'Faisalabad', rm: 'Faisalabad', ur: 'فیصل آباد' }, lat: 31.4187, lon: 73.0791, aliases: ['faisalabad', 'fsd'] },
    { id: 'jaranwala', name: { en: 'Jaranwala', rm: 'Jaranwala', ur: 'جرانوالہ' }, lat: 31.3349, lon: 73.4194, aliases: ['jaranwala', 'jaranwala city'] },
    { id: 'lahore', name: { en: 'Lahore', rm: 'Lahore', ur: 'لاہور' }, lat: 31.5204, lon: 74.3587, aliases: ['lahore'] },
    { id: 'karachi', name: { en: 'Karachi', rm: 'Karachi', ur: 'کراچی' }, lat: 24.8607, lon: 67.0011, aliases: ['karachi'] },
    { id: 'islamabad', name: { en: 'Islamabad', rm: 'Islamabad', ur: 'اسلام آباد' }, lat: 33.6844, lon: 73.0479, aliases: ['islamabad'] },
    { id: 'rawalpindi', name: { en: 'Rawalpindi', rm: 'Rawalpindi', ur: 'راولپنڈی' }, lat: 33.5651, lon: 73.0169, aliases: ['rawalpindi', 'pindi'] },
    { id: 'multan', name: { en: 'Multan', rm: 'Multan', ur: 'ملتان' }, lat: 30.1575, lon: 71.5249, aliases: ['multan'] },
    { id: 'larkana', name: { en: 'Larkana', rm: 'Larkana', ur: 'لاڑکانہ' }, lat: 27.5590, lon: 68.2120, aliases: ['larkana'] },
    { id: 'sukkur', name: { en: 'Sukkur', rm: 'Sukkur', ur: 'سکھر' }, lat: 27.7052, lon: 68.8574, aliases: ['sukkur'] },
    { id: 'hyderabad', name: { en: 'Hyderabad', rm: 'Hyderabad', ur: 'حیدرآباد' }, lat: 25.3960, lon: 68.3578, aliases: ['hyderabad'] },
    { id: 'peshawar', name: { en: 'Peshawar', rm: 'Peshawar', ur: 'پشاور' }, lat: 34.0151, lon: 71.5249, aliases: ['peshawar'] },
    { id: 'quetta', name: { en: 'Quetta', rm: 'Quetta', ur: 'کوئٹہ' }, lat: 30.1798, lon: 66.9750, aliases: ['quetta'] },
    { id: 'gujranwala', name: { en: 'Gujranwala', rm: 'Gujranwala', ur: 'گوجرانوالہ' }, lat: 32.1877, lon: 74.1945, aliases: ['gujranwala'] },
    { id: 'sialkot', name: { en: 'Sialkot', rm: 'Sialkot', ur: 'سیالکوٹ' }, lat: 32.4945, lon: 74.5229, aliases: ['sialkot'] },
    { id: 'bahawalpur', name: { en: 'Bahawalpur', rm: 'Bahawalpur', ur: 'بہاولپور' }, lat: 29.3956, lon: 71.6836, aliases: ['bahawalpur'] },
    { id: 'sargodha', name: { en: 'Sargodha', rm: 'Sargodha', ur: 'سرگودھا' }, lat: 32.0836, lon: 72.6711, aliases: ['sargodha'] },
    { id: 'sahiwal', name: { en: 'Sahiwal', rm: 'Sahiwal', ur: 'ساہیوال' }, lat: 30.6682, lon: 73.1114, aliases: ['sahiwal'] },
    { id: 'okara', name: { en: 'Okara', rm: 'Okara', ur: 'اوکاڑہ' }, lat: 30.8138, lon: 73.4534, aliases: ['okara'] },
    { id: 'sheikhupura', name: { en: 'Sheikhupura', rm: 'Sheikhupura', ur: 'شیخوپورہ' }, lat: 31.7131, lon: 73.9783, aliases: ['sheikhupura'] },
    { id: 'tobateksingh', name: { en: 'Toba Tek Singh', rm: 'Toba Tek Singh', ur: 'ٹوبہ ٹیک سنگھ' }, lat: 30.9713, lon: 72.4826, aliases: ['toba tek singh', 'tobateksingh', 'toba'] }
  ];

  /* Six symptom preset chips. Each inserts a short sentence the tag system understands in all three languages. */
  DATA.SYMPTOM_PRESETS = [
    { id: 'fever', icon: 'fever', label: { en: 'Fever', rm: 'Bukhar', ur: 'بخار' }, text: { en: 'I have fever', rm: 'Mujhe bukhar hai', ur: 'مجھے بخار ہے' } },
    { id: 'cough', icon: 'cough', label: { en: 'Cough', rm: 'Khansi', ur: 'کھانسی' }, text: { en: 'I have a cough', rm: 'Mujhe khansi hai', ur: 'مجھے کھانسی ہے' } },
    { id: 'chest', icon: 'chest', label: { en: 'Chest pain', rm: 'Seene mein dard', ur: 'سینے میں درد' }, text: { en: 'I have chest pain', rm: 'Mujhe seene mein dard hai', ur: 'میرے سینے میں درد ہے' } },
    { id: 'breath', icon: 'breath', label: { en: 'Difficulty breathing', rm: 'Saans ki takleef', ur: 'سانس کی تکلیف' }, text: { en: 'I have difficulty breathing', rm: 'Mujhe saans lene mein mushkil hai', ur: 'مجھے سانس لینے میں مشکل ہے' } },
    { id: 'stomach', icon: 'stomach', label: { en: 'Stomach pain', rm: 'Pait dard', ur: 'پیٹ درد' }, text: { en: 'I have stomach pain', rm: 'Mujhe pait dard hai', ur: 'میرے پیٹ میں درد ہے' } },
    { id: 'weak', icon: 'weak', label: { en: 'Weakness', rm: 'Kamzori', ur: 'کمزوری' }, text: { en: 'I have weakness', rm: 'Mujhe kamzori hai', ur: 'مجھے کمزوری ہے' } }
  ];

  /* Example chips: fill the text and sensible answers for a quick demo */
  DATA.EXAMPLES = [
    {
      text: { en: 'I have had a fever for 3 days', rm: 'Mujhe 3 din se bukhar hai', ur: 'مجھے 3 دن سے بخار ہے' },
      ageGroup: 'adult', duration: 'over3', severity: 'moderate', pregnant: 'no'
    },
    {
      text: { en: 'Chest pain and difficulty breathing', rm: 'Seene mein dard hai aur saans mushkil hai', ur: 'سینے میں درد ہے اور سانس مشکل ہے' },
      ageGroup: 'adult', duration: 'today', severity: 'severe', pregnant: 'no'
    },
    {
      text: { en: 'Mild cough since yesterday', rm: 'Halki khansi hai kal se', ur: 'ہلکی کھانسی ہے کل سے' },
      ageGroup: 'adult', duration: 'today', severity: 'mild', pregnant: 'no'
    }
  ];

  /* ------------------------------------------------------------------
   * 5. Safe guidance building blocks (all three languages)
   * ------------------------------------------------------------------ */
  DATA.CONTENT = {
    careDo: [
      { en: 'Rest and sleep. Keep the patient comfortable.', rm: 'Aaram karein aur neend puri karein. Mareez ko araam se rakhein.', ur: 'آرام کریں اور نیند پوری کریں۔ مریض کو آرام سے رکھیں۔' },
      { en: 'Drink clean water or fluids often, in small sips.', rm: 'Saaf pani ya tarseel thore thore ghoont mein baar baar piyein.', ur: 'صاف پانی یا مشروبات تھوڑے تھوڑے گھونٹ میں بار بار پئیں۔' },
      { en: 'Eat light, fresh food when hungry.', rm: 'Bhook lage to halka aur taza khana khayein.', ur: 'بھوک لگے تو ہلکا اور تازہ کھانا کھائیں۔' },
      { en: 'Wash hands with soap and keep the patient\'s things clean.', rm: 'Sabun se haath dhoyein aur mareez ki cheezon ko saaf rakhein.', ur: 'صابن سے ہاتھ دھوئیں اور مریض کی چیزوں کو صاف رکھیں۔' },
      { en: 'Watch the symptoms and note if they get worse.', rm: 'Alamaat par nazar rakhein aur agar barh jayein to note karein.', ur: 'علامات پر نظر رکھیں اور اگر بڑھ جائیں تو نوٹ کریں۔' }
    ],
    careWatch: [
      { en: 'Fever that lasts 3 days or more', rm: 'Bukhar jo 3 din ya zyada rahe', ur: 'بخار جو 3 دن یا زیادہ رہے' },
      { en: 'Cannot drink or keep fluids down; repeated vomiting', rm: 'Pani ya tarseel na pi sake ya andar na ruke; baar baar ultiyan', ur: 'پانی یا مشروبات نہ پی سکے یا اندر نہ رکے؛ بار بار الٹیاں' },
      { en: 'Difficulty breathing or chest pain', rm: 'Saans lene mein mushkil ya seene mein dard', ur: 'سانس لینے میں مشکل یا سینے میں درد' },
      { en: 'Very sleepy, confused, or unconscious', rm: 'Bohat neend, ulajhan, ya behoshi', ur: 'بہت نیند، الجھن، یا بے ہوشی' },
      { en: 'Fits (daura), any bleeding, or getting worse quickly', rm: 'Daura, khoon behna, ya jaldi kharab hona', ur: 'دورہ، خون بہنا، یا تیزی سے خراب ہونا' }
    ],
    careBack: [
      { en: 'Go to the BHU/RHC or hospital at once if any warning sign above appears.', rm: 'Upar di gayi koi bhi khatarnak nishani dikhe to foran BHU/RHC ya hospital jayein.', ur: 'اوپر دی گئی کوئی بھی خطرناک علامت نظر آئے تو فوراً BHU/RHC یا ہسپتال جائیں۔' },
      { en: 'If there is no improvement in 2 days, or it gets worse, visit the BHU or RHC.', rm: 'Agar 2 din mein behtari na ho, ya halat kharab ho, to BHU ya RHC jayein.', ur: 'اگر 2 دن میں بہتری نہ ہو، یا حالت خراب ہو، تو BHU یا RHC جائیں۔' },
      { en: 'For a child under 5, an elderly person, or a pregnant woman, do not wait: visit the BHU today.', rm: '5 saal se chhote bache, buzurg, ya hamal wali khatoon ke liye intezar na karein: aaj hi BHU jayein.', ur: '5 سال سے چھوٹے بچے، بزرگ، یا حاملہ خاتون کے لیے انتظار نہ کریں: آج ہی BHU جائیں۔' }
    ],
    careAvoid: [
      { en: 'Do not take any medicine without advice from a doctor or nurse.', rm: 'Doctor ya nurse ke mashware ke baghair koi dawai na lein.', ur: 'ڈاکٹر یا نرس کے مشورے کے بغیر کوئی دوا نہ لیں۔' },
      { en: 'Do not use someone else\'s prescription or advice.', rm: 'Kisi aur ka nuskha ya mashwara istemal na karein.', ur: 'کسی اور کا نسخہ یا مشورہ استعمال نہ کریں۔' },
      { en: 'Do not stop eating or drinking.', rm: 'Khana ya pani peena band na karein.', ur: 'کھانا یا پانی پینا بند نہ کریں۔' },
      { en: 'Do not ignore the warning signs or wait for tomorrow.', rm: 'Khatarnak nishaniyon ko ignore na karein aur kal ka intezar na karein.', ur: 'خطرناک علامات کو نظر انداز نہ کریں اور کل کا انتظار نہ کریں۔' }
    ],
    redDo: [
      { en: 'Call 1122 now and follow their instructions.', rm: 'Abhi 1122 par call karein aur un ki hidayat maanein.', ur: 'ابھی 1122 پر کال کریں اور ان کی ہدایت مانیں۔' },
      { en: 'Go to the nearest THQ or DHQ hospital now. Do not wait.', rm: 'Abhi qareebi THQ ya DHQ hospital jayein. Intezar na karein.', ur: 'ابھی قریبی THQ یا DHQ ہسپتال جائیں۔ انتظار نہ کریں۔' },
      { en: 'Keep the patient sitting or lying comfortably and stay calm.', rm: 'Mareez ko araam se bithayein ya litayein aur pur-sukoon rahein.', ur: 'مریض کو آرام سے بٹھائیں یا لٹائیں اور پرسکون رہیں۔' },
      { en: 'Take one attendant with you and tell the hospital what happened.', rm: 'Ek sath rehne wala insaan le kar jayein aur hospital mein batayein kya hua.', ur: 'ایک ساتھ رہنے والا شخص ساتھ لے کر جائیں اور ہسپتال میں بتائیں کیا ہوا۔' }
    ],
    redAvoid: [
      { en: 'Do not wait at home or try home remedies first.', rm: 'Ghar par intezar na karein aur pehle ghareloo totke na azmayein.', ur: 'گھر پر انتظار نہ کریں اور پہلے گھریلو ٹوٹکے نہ آزمائیں۔' },
      { en: 'Do not drive yourself if you feel very unwell; ask someone to take you.', rm: 'Agar bohat be-chaini ho to khud gaari na chalayein; kisi se le jane ko kahein.', ur: 'اگر بہت بے چینی ہو تو خود گاڑی نہ چلائیں؛ کسی سے لے جانے کو کہیں۔' },
      { en: 'Do not take any medicine without the doctor\'s advice.', rm: 'Doctor ke mashware ke baghair koi dawai na lein.', ur: 'ڈاکٹر کے مشورے کے بغیر کوئی دوا نہ لیں۔' }
    ],
    carry: [
      { en: 'CNIC or B-Form', rm: 'CNIC ya B-Form', ur: 'شناختی کارڈ یا ب فارم' },
      { en: 'Previous reports and prescriptions', rm: 'Purani reports aur nuskhe', ur: 'پرانی رپورٹیں اور نسخے' },
      { en: 'Clean drinking water', rm: 'Peene ka saaf pani', ur: 'پینے کا صاف پانی' },
      { en: 'Mobile phone and charger', rm: 'Mobile aur charger', ur: 'موبائل اور چارجر' },
      { en: 'One attendant (family member)', rm: 'Ek sath rehne wala (khandan ka fard)', ur: 'ایک ساتھ رہنے والا (خاندان کا فرد)' }
    ]
  };

  /* ------------------------------------------------------------------
   * 6. Interface strings (English, Roman Urdu, Urdu)
   * ------------------------------------------------------------------ */
  DATA.UI = {
    pitch: {
      en: 'HealthBridge AI is not just a chatbot. It is a team of 6 AI agents that helps rural patients make the right decision at the right time: when to stay home, when to visit the BHU, and when to call emergency immediately.',
      rm: 'HealthBridge AI sirf ek chatbot nahi hai. Ye 6 AI agents ki team hai jo gaon ke mareez ko sahi waqt par sahi faisla lene mein madad deti hai: kab ghar par rehna hai, kab BHU jana hai, aur kab foran emergency ko call karna hai.',
      ur: 'HealthBridge AI صرف ایک چیٹ بوٹ نہیں ہے۔ یہ 6 AI ایجنٹس کی ٹیم ہے جو دیہی مریضوں کو صحیح وقت پر صحیح فیصلہ لینے میں مدد دیتی ہے: کب گھر پر رہنا ہے، کب BHU جانا ہے، اور کب فوراً ایمرجنسی کو کال کرنا ہے۔'
    },
    language: { en: 'Language', rm: 'Zaban', ur: 'زبان' },
    emergencyCall: { en: 'Emergency: Call 1122', rm: 'Emergency: 1122 par call karein', ur: 'ایمرجنسی: 1122 پر کال کریں' },
    privacy: {
      en: 'Your health details stay on this device and are not shared.',
      rm: 'Aap ki sehat ki maloomat isi device par rehti hai aur kisi ke sath share nahi hoti.',
      ur: 'آپ کی صحت کی معلومات اسی ڈیوائس پر رہتی ہے اور کسی کے ساتھ شیئر نہیں ہوتیں۔'
    },
    inputTitle: { en: 'Tell us how you feel', rm: 'Batayein aap ko kya takleef hai', ur: 'بتائیں آپ کو کیا تکلیف ہے' },
    inputPlaceholder: {
      en: 'Type your symptoms in Urdu, Roman Urdu or English...',
      rm: 'Apni alamaat Urdu, Roman Urdu ya English mein likhein...',
      ur: 'اپنی علامات اردو، رومن اردو یا انگریزی میں لکھیں...'
    },
    examplesLabel: { en: 'Examples (tap to fill):', rm: 'Misalein (tap karein):', ur: 'مثالیں (ٹیپ کریں):' },
    micSay: { en: 'Speak your symptoms', rm: 'Bol kar batayein', ur: 'بول کر بتائیں' },
    micListening: { en: 'Listening... tap again to stop.', rm: 'Sun rahe hain... band karne ke liye dobara tap karein.', ur: 'سن رہے ہیں... بند کرنے کے لیے دوبارہ ٹیپ کریں۔' },
    micOff: {
      en: 'Voice input is not available on this browser. Please type your symptoms.',
      rm: 'Is browser mein voice input nahi hai. Barah-e-karam alamaat likh dein.',
      ur: 'اس براؤزر میں وائس ان پٹ دستیاب نہیں۔ براہِ کرم علامات لکھ دیں۔'
    },
    micErr: {
      en: 'Could not hear you. Please try again or type your symptoms.',
      rm: 'Aawaz nahi aa saki. Dobara koshish karein ya alamaat likh dein.',
      ur: 'آواز نہیں آ سکی۔ دوبارہ کوشش کریں یا علامات لکھ دیں۔'
    },
    micNoSpeech: {
      en: 'No speech detected. Please try again or type your symptoms.',
      rm: 'Koi aawaz nahi mili. Dobara koshish karein ya alamaat likh dein.',
      ur: 'کوئی آواز نہیں ملی۔ دوبارہ کوشش کریں یا علامات لکھ دیں۔'
    },
    qAge: { en: 'Who is the patient?', rm: 'Mareez kaun hai?', ur: 'مریض کون ہے؟' },
    opt_child: { en: 'Child (under 12)', rm: 'Bacha (12 saal se kam)', ur: 'بچہ (12 سال سے کم)' },
    opt_adult: { en: 'Adult', rm: 'Bara insaan', ur: 'بالغ' },
    opt_elderly: { en: 'Elderly (60+)', rm: 'Buzurg (60+)', ur: 'بزرگ (60+)' },
    qDuration: { en: 'How long have these symptoms been there?', rm: 'Ye alamaat kitne din se hain?', ur: 'یہ علامات کتنے دن سے ہیں؟' },
    opt_today: { en: 'Today', rm: 'Aaj', ur: 'آج' },
    opt_two3: { en: '2 to 3 days', rm: '2 se 3 din', ur: '2 سے 3 دن' },
    opt_over3: { en: 'More than 3 days', rm: '3 din se zyada', ur: '3 دن سے زیادہ' },
    qSeverity: { en: 'How severe is it?', rm: 'Takleef kitni zyada hai?', ur: 'تکلیف کتنی شدید ہے؟' },
    opt_mild: { en: 'Mild', rm: 'Halki', ur: 'ہلکی' },
    opt_moderate: { en: 'Moderate', rm: 'Darmiyani', ur: 'درمیانی' },
    opt_severe: { en: 'Severe', rm: 'Shadeed', ur: 'شدید' },
    qPregnant: { en: 'Is the patient pregnant?', rm: 'Kya mareez hamal se hai?', ur: 'کیا مریضہ حاملہ ہے؟' },
    opt_no: { en: 'No', rm: 'Nahi', ur: 'نہیں' },
    opt_yes: { en: 'Yes', rm: 'Haan', ur: 'ہاں' },
    checkNow: { en: 'Check now', rm: 'Abhi check karein', ur: 'ابھی چیک کریں' },
    resetForm: { en: 'Clear', rm: 'Saaf karein', ur: 'صاف کریں' },
    answerHint: {
      en: 'Tap one answer in each row. If an answer is missing, HealthBridge chooses the safer level (Yellow at minimum).',
      rm: 'Har saf mein ek jawab tap karein. Agar koi jawab na ho to HealthBridge zyada mehfooz level (kam az kam Yellow) chunti hai.',
      ur: 'ہر قطار میں ایک جواب ٹیپ کریں۔ اگر کوئی جواب نہ ہو تو HealthBridge زیادہ محفوظ درجہ (کم از کم Yellow) چنتا ہے۔'
    },
    traceTitle: { en: 'How the 6 agents worked', rm: '6 agents ne kaise kaam kiya', ur: '6 ایجنٹس نے کیسے کام کیا' },
    agent_intake: { en: 'Symptom Intake Agent', rm: 'Alamaat Samajhne Wala Agent', ur: 'علامات سمجھنے والا ایجنٹ' },
    agent_override: { en: 'Emergency Override Agent', rm: 'Emergency Override Agent', ur: 'ایمرجنسی اوور رائیڈ ایجنٹ' },
    agent_rag: { en: 'RAG Triage Agent', rm: 'RAG Triage Agent', ur: 'RAG ٹرائیج ایجنٹ' },
    agent_guidance: { en: 'Health Guidance Agent', rm: 'Sehat ki Rehnumai Agent', ur: 'صحت رہنمائی ایجنٹ' },
    agent_nav: { en: 'Care Navigation Agent', rm: 'Ilaaj ki Jagah Batane Wala Agent', ur: 'علاج کی جگہ بتانے والا ایجنٹ' },
    agent_followup: { en: 'Follow-Up Agent', rm: 'Follow-Up Agent', ur: 'فالو اپ ایجنٹ' },
    status_pending: { en: 'Waiting', rm: 'Intezar', ur: 'انتظار' },
    status_running: { en: 'Working...', rm: 'Kaam jaari...', ur: 'کام جاری...' },
    status_done: { en: 'Done', rm: 'Mukammal', ur: 'مکمل' },
    status_skipped: { en: 'Skipped', rm: 'Chhora gaya', ur: 'چھوڑ دیا گیا' },
    out_offlineMode: { en: 'Offline dictionary mode', rm: 'Offline dictionary mode', ur: 'آف لائن ڈکشنری موڈ' },
    out_aiUnderstood: { en: 'AI understood', rm: 'AI ne samjha', ur: 'AI نے سمجھا' },
    out_override_aiFlag: { en: 'AI intake flagged emergency wording', rm: 'AI intake ne emergency wali baat batayi', ur: 'AI انٹیک نے ایمرجنسی کی بات بتائی' },
    why_aiEmergency: {
      en: 'The AI intake flagged possible emergency wording in your message. This can only raise the level, never lower it.',
      rm: 'AI intake ne aap ke message mein possible emergency wali baat batayi. Ye level sirf barha sakta hai, kam nahi kar sakta.',
      ur: 'AI انٹیک نے آپ کے پیغام میں ممکنہ ایمرجنسی کی بات بتائی۔ یہ درجہ صرف بڑھا سکتا ہے، کم نہیں کر سکتا۔'
    },
    out_found: { en: 'Signs found', rm: 'Alamaat milin', ur: 'علامات ملیں' },
    out_noSigns: { en: 'no clear symptom words found', rm: 'koi wazeh alamaat nahi milin', ur: 'کوئی واضح علامت نہیں ملی' },
    out_notSelected: { en: 'not selected', rm: 'select nahi kiya', ur: 'منتخب نہیں' },
    out_safer: { en: 'missing answer -> safer level', rm: 'jawab adhoora -> mehfooz level', ur: 'جواب ادھورا -> محفوظ درجہ' },
    out_override_none: { en: 'No emergency red flags found', rm: 'Emergency ki koi nishani nahi mili', ur: 'ایمرجنسی کی کوئی علامت نہیں ملی' },
    out_override_hit: { en: 'EMERGENCY rule matched', rm: 'EMERGENCY rule mila', ur: 'ایمرجنسی اصول لاگو' },
    out_rag_matched: { en: 'Best match', rm: 'Behtareen match', ur: 'بہترین میچ' },
    out_rag_none: {
      en: 'No matching guideline -> Yellow (BHU) for safety',
      rm: 'Koi guideline match nahi -> mehfooz level Yellow (BHU)',
      ur: 'کوئی گائیڈ لائن مماثل نہیں -> محفوظ درجہ Yellow (BHU)'
    },
    out_guidance_ready: { en: 'Safe home guidance ready', rm: 'Mehfooz ghar ka khayal tayyar hai', ur: 'محفوظ گھریلو رہنمائی تیار ہے' },
    out_guidance_skipped: { en: 'skipped: emergency referral instead', rm: 'skip: emergency referral di gayi', ur: 'چھوڑ دیا گیا: ایمرجنسی ریفرل' },
    out_guidance_none: {
      en: 'No home advice given (no source matched)',
      rm: 'Ghar ka koi mashwara nahi diya gaya (koi source nahi mila)',
      ur: 'گھریلو مشورہ نہیں دیا گیا (کوئی ذریعہ نہیں ملا)'
    },
    out_nav_green: {
      en: 'Home care + follow-up; BHU if not better',
      rm: 'Ghar par khayal + follow-up; behtar na ho to BHU',
      ur: 'گھر پر دیکھ بھال + فالو اپ؛ بہتر نہ ہو تو BHU'
    },
    out_nav_yellow: { en: 'Visit BHU or RHC today', rm: 'Aaj hi BHU ya RHC jayein', ur: 'آج ہی BHU یا RHC جائیں' },
    out_nav_red: {
      en: 'Call 1122 now + go to THQ or DHQ hospital',
      rm: 'Abhi 1122 par call karein + THQ ya DHQ hospital jayein',
      ur: 'ابھی 1122 پر کال کریں + THQ یا DHQ ہسپتال جائیں'
    },
    out_followup: {
      en: '6-hour and 24-hour check set (demo only, no real SMS or call)',
      rm: '6 ghante aur 24 ghante ka check tay (sirf demo, asli SMS ya call nahi)',
      ur: '6 گھنٹے اور 24 گھنٹے کا چیک مقرر (صرف ڈیمو، اصل SMS یا کال نہیں)'
    },
    risk_green: { en: 'Green: home care', rm: 'Green: ghar par khayal', ur: 'سبز: گھر پر دیکھ بھال' },
    risk_yellow: { en: 'Yellow: visit BHU or RHC', rm: 'Yellow: BHU ya RHC jayein', ur: 'پیلا: BHU یا RHC جائیں' },
    risk_red: { en: 'Red: emergency', rm: 'Red: emergency', ur: 'سرخ: ایمرجنسی' },
    riskWord_green: { en: 'GREEN', rm: 'GREEN', ur: 'سبز' },
    riskWord_yellow: { en: 'YELLOW', rm: 'YELLOW', ur: 'پیلا' },
    riskWord_red: { en: 'RED', rm: 'RED', ur: 'سرخ' },
    riskDesc_green: {
      en: 'You can take care at home and watch the symptoms. Keep the follow-up checks.',
      rm: 'Aap ghar par khayal rakh sakte hain aur alamaat par nazar rakhein. Follow-up checks poore karein.',
      ur: 'آپ گھر پر دیکھ بھال کر سکتے ہیں اور علامات پر نظر رکھیں۔ فالو اپ چیک پورے کریں۔'
    },
    riskDesc_yellow: {
      en: 'Visit a BHU or RHC today for a check-up. Do not wait for it to get worse.',
      rm: 'Aaj hi check-up ke liye BHU ya RHC jayein. Behtar hone ka intezar na karein.',
      ur: 'آج ہی معائنے کے لیے BHU یا RHC جائیں۔ بگڑنے کا انتظار نہ کریں۔'
    },
    riskDesc_red: {
      en: 'Call 1122 now and go to the nearest THQ or DHQ hospital. Do not wait.',
      rm: 'Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein. Intezar na karein.',
      ur: 'ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔ انتظار نہ کریں۔'
    },
    whyLabel: { en: 'Why this level:', rm: 'Ye level kyun:', ur: 'یہ درجہ کیوں:' },
    why_missingAge: {
      en: 'Age group not selected, so the safer level was chosen.',
      rm: 'Umar ka group select nahi, is liye mehfooz level chuna gaya.',
      ur: 'عمر کا گروپ منتخب نہیں، اس لیے محفوظ درجہ چنا گیا۔'
    },
    why_missingDuration: {
      en: 'Duration not selected, so the safer level was chosen.',
      rm: 'Alamaat kitne din se hain ye select nahi, is liye mehfooz level chuna gaya.',
      ur: 'علامات کتنے دن سے ہیں یہ منتخب نہیں، اس لیے محفوظ درجہ چنا گیا۔'
    },
    why_missingSeverity: {
      en: 'Severity not selected, so the safer level was chosen.',
      rm: 'Takleef ki shiddat select nahi, is liye mehfooz level chuna gaya.',
      ur: 'تکلیف کی شدت منتخب نہیں، اس لیے محفوظ درجہ چنا گیا۔'
    },
    why_fever3: {
      en: 'Fever has been there for more than a day, so a BHU or RHC check is needed today.',
      rm: 'Bukhar ek din se zyada hai, is liye aaj BHU ya RHC check zaroori hai.',
      ur: 'بخار ایک دن سے زیادہ ہے، اس لیے آج BHU یا RHC معائنہ ضروری ہے۔'
    },
    why_highFever: { en: 'High fever needs a check today.', rm: 'Tez bukhar ka aaj check zaroori hai.', ur: 'تیز بخار کا آج معائنہ ضروری ہے۔' },
    why_vulnerableLong: {
      en: 'For a child, elderly or pregnant patient, symptoms lasting more than a day need a BHU check.',
      rm: 'Bache, buzurg ya hamal wali mareez ke liye ek din se zyada alamaat par BHU check zaroori hai.',
      ur: 'بچے، بزرگ یا حاملہ مریض کے لیے ایک دن سے زیادہ علامات پر BHU معائنہ ضروری ہے۔'
    },
    why_vulnerableModerate: {
      en: 'For a child, elderly or pregnant patient, moderate severity needs a BHU check.',
      rm: 'Bache, buzurg ya hamal wali mareez ke liye darmiyani shiddat par BHU check zaroori hai.',
      ur: 'بچے، بزرگ یا حاملہ مریض کے لیے درمیانی شدت پر BHU معائنہ ضروری ہے۔'
    },
    why_severe: { en: 'Severe symptoms need a BHU or RHC check today.', rm: 'Shadeed alamaat ka aaj BHU ya RHC check zaroori hai.', ur: 'شدید علامات کا آج BHU یا RHC معائنہ ضروری ہے۔' },
    why_noMatch: {
      en: 'No guideline passage matched these symptoms, so no home advice is given.',
      rm: 'In alamaat se koi guideline match nahi hui, is liye ghar ka mashwara nahi diya gaya.',
      ur: 'ان علامات سے کوئی گائیڈ لائن مماثل نہیں ہوئی، اس لیے گھریلو مشورہ نہیں دیا گیا۔'
    },
    why_override: {
      en: 'Emergency rule matched, so home care is skipped.',
      rm: 'Emergency rule match hua, is liye ghar ka khayal skip kiya gaya.',
      ur: 'ایمرجنسی اصول لاگو ہوا، اس لیے گھریلو دیکھ بھال چھوڑ دی گئی۔'
    },
    secNow: { en: 'What to do now', rm: 'Abhi kya karein', ur: 'ابھی کیا کریں' },
    secAvoid: { en: 'What not to do', rm: 'Kya na karein', ur: 'کیا نہ کریں' },
    secGo: { en: 'Where to go', rm: 'Kahan jayein', ur: 'کہاں جائیں' },
    secCarry: { en: 'What to carry', rm: 'Sath kya le jayein', ur: 'ساتھ کیا لے جائیں' },
    secSource: { en: 'Guideline source used', rm: 'Istemaal shuda guideline', ur: 'استعمال شدہ گائیڈ لائن' },
    secFollow: { en: 'Follow-up (demo)', rm: 'Follow-up (demo)', ur: 'فالو اپ (ڈیمو)' },
    secWatch: { en: 'What to watch for', rm: 'In par nazar rakhein', ur: 'ان پر نظر رکھیں' },
    secBack: { en: 'Go to hospital or come back if', rm: 'In surton mein hospital jayein ya wapas aayein', ur: 'ان صورتوں میں ہسپتال جائیں یا واپس آئیں' },
    goGreen: {
      en: 'Stay home and follow the steps above. Keep the 6-hour and 24-hour follow-up checks.',
      rm: 'Ghar par rahein aur upar diye steps par amal karein. 6 ghante aur 24 ghante ke follow-up checks poore karein.',
      ur: 'گھر پر رہیں اور اوپر دیے مراحل پر عمل کریں۔ 6 گھنٹے اور 24 گھنٹے کے فالو اپ چیک پورے کریں۔'
    },
    errNoText: {
      en: 'Please type or say your symptoms first.',
      rm: 'Pehle apni alamaat likhein ya bolein.',
      ur: 'پہلے اپنی علامات لکھیں یا بولیں۔'
    },
    simulateAgain: {
      en: 'Simulate follow-up again',
      rm: 'Follow-up dobara chalayein',
      ur: 'فالو اپ دوبارہ چلائیں'
    },
    goYellow: { en: 'Go to a BHU or RHC today.', rm: 'Aaj hi BHU ya RHC jayein.', ur: 'آج ہی BHU یا RHC جائیں۔' },
    goRed: {
      en: 'Call 1122 now. Go to the nearest THQ or DHQ hospital now. Do not wait.',
      rm: 'Abhi 1122 par call karein. Abhi qareebi THQ ya DHQ hospital jayein. Intezar na karein.',
      ur: 'ابھی 1122 پر کال کریں۔ ابھی قریبی THQ یا DHQ ہسپتال جائیں۔ انتظار نہ کریں۔'
    },
    nav_home: { en: 'Home with follow-up', rm: 'Ghar par, follow-up ke sath', ur: 'گھر پر، فالو اپ کے ساتھ' },
    nav_yellow: { en: 'BHU or RHC today', rm: 'Aaj BHU ya RHC', ur: 'آج BHU یا RHC' },
    nav_red: { en: '1122 + THQ or DHQ now', rm: '1122 + abhi THQ ya DHQ', ur: '1122 + ابھی THQ یا DHQ' },
    demoFacility: {
      en: 'Demo facility data - names are placeholders. Ask locally for the nearest facility.',
      rm: 'Demo facility data - naam sirf namoonay hain. Qareebi facility ka pata mahalay se poochein.',
      ur: 'ڈیمو سہولت ڈیٹا - نام صرف نمونے ہیں۔ قریبی سہولت کا پتہ مقامی طور پر پوچھیں۔'
    },
    noMatchText: {
      en: 'No matching guidance was found for these symptoms. HealthBridge does not invent advice. Please visit a BHU or RHC today.',
      rm: 'In alamaat ke liye koi matching guideline nahi mili. HealthBridge apni taraf se mashwara nahi banata. Barah-e-karam aaj hi BHU ya RHC jayein.',
      ur: 'ان علامات کے لیے کوئی مماثل گائیڈ لائن نہیں ملی۔ HealthBridge اپنی طرف سے مشورہ نہیں بناتا۔ براہِ کرم آج ہی BHU یا RHC جائیں۔'
    },
    follow6: {
      en: 'At 6 hours: check again - better, same or worse?',
      rm: '6 ghante baad: dobara poochein - behtar, waisa hi ya kharab?',
      ur: '6 گھنٹے بعد: دوبارہ پوچھیں - بہتر، ویسا ہی یا خراب؟'
    },
    follow24: {
      en: 'At 24 hours: if not better or getting worse, go to the BHU or RHC (hospital if Red).',
      rm: '24 ghante baad: agar behtar na ho ya kharab ho to BHU ya RHC jayein (Red ho to hospital).',
      ur: '24 گھنٹے بعد: اگر بہتر نہ ہو یا خراب ہو تو BHU یا RHC جائیں (Red ہو تو ہسپتال)۔'
    },
    followDemo: {
      en: 'Demo follow-up flow only - no real SMS or phone call is sent.',
      rm: 'Ye sirf demo follow-up hai - asli SMS ya call nahi jata.',
      ur: 'یہ صرف ڈیمو فالو اپ ہے - اصل SMS یا کال نہیں جاتی۔'
    },
    simulateBtn: { en: 'Simulate follow-up', rm: 'Follow-up simulate karein', ur: 'فالو اپ چلائیں (ڈیمو)' },
    followQuestion: { en: 'Are you better, same, or worse?', rm: 'Kya aap behtar hain, waisa hi hai, ya kharab?', ur: 'کیا آپ بہتر ہیں، ویسے ہی ہیں، یا خراب؟' },
    better: { en: 'Better', rm: 'Behtar', ur: 'بہتر' },
    same: { en: 'Same', rm: 'Waisa hi', ur: 'ویسا ہی' },
    worse: { en: 'Worse', rm: 'Kharab', ur: 'خراب' },
    afterBetter: {
      en: 'Follow-up (demo): you said better. Keep doing the home care and keep the 24-hour check.',
      rm: 'Follow-up (demo): aap ne kaha behtar. Ghar ka khayal jari rakhein aur 24 ghante ka check bhi.',
      ur: 'فالو اپ (ڈیمو): آپ نے کہا بہتر۔ گھریلو دیکھ بھال جاری رکھیں اور 24 گھنٹے کا چیک بھی۔'
    },
    afterSame: {
      en: 'Follow-up (demo): you said the same. The level stays the same. If not better by the 24-hour check, go to the BHU or RHC.',
      rm: 'Follow-up (demo): aap ne kaha waisa hi. Level wahi rehta hai. 24 ghante ke check tak behtar na ho to BHU ya RHC jayein.',
      ur: 'فالو اپ (ڈیمو): آپ نے کہا ویسا ہی۔ درجہ وہی رہتا ہے۔ 24 گھنٹے کے چیک تک بہتر نہ ہو تو BHU یا RHC جائیں۔'
    },
    afterWorseGY: {
      en: 'Follow-up (demo): you said worse. The level is raised from Green to Yellow. Visit a BHU or RHC today.',
      rm: 'Follow-up (demo): aap ne kaha kharab. Level Green se Yellow kar diya gaya. Aaj hi BHU ya RHC jayein.',
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ درجہ Green سے Yellow کر دیا گیا۔ آج ہی BHU یا RHC جائیں۔'
    },
    afterWorseYR: {
      en: 'Follow-up (demo): you said worse. The level is raised from Yellow to Red. Call 1122 now and go to the nearest THQ or DHQ hospital.',
      rm: 'Follow-up (demo): aap ne kaha kharab. Level Yellow se Red kar diya gaya. Abhi 1122 par call karein aur qareebi THQ ya DHQ hospital jayein.',
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ درجہ Yellow سے Red کر دیا گیا۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔'
    },
    afterWorseRR: {
      en: 'Follow-up (demo): you said worse. It is already Red. Call 1122 now and do not wait.',
      rm: 'Follow-up (demo): aap ne kaha kharab. Ye pehle se Red hai. Abhi 1122 par call karein aur intezar na karein.',
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ یہ پہلے سے Red ہے۔ ابھی 1122 پر کال کریں اور انتظار نہ کریں۔'
    },
    printBtn: { en: 'Print or save report', rm: 'Report print ya save karein', ur: 'رپورٹ پرنٹ یا محفوظ کریں' },
    roadmapTag: { en: 'Future work - not built yet', rm: 'Mustaqbil ka kaam - abhi bana hua nahi', ur: 'مستقبل کا کام - ابھی بنا ہوا نہیں' },
    roadmapTitle: { en: 'Roadmap', rm: 'Roadmap', ur: 'روڈ میپ' },
    road1: { en: 'Family health profiles', rm: 'Khandan ke sehat profiles', ur: 'خاندانی صحت پروفائلز' },
    road2: { en: 'Medicine reminders', rm: 'Dawai ki yaad dehani', ur: 'دوا کی یاد دہانی' },
    road3: { en: 'Offline guidance cards', rm: 'Offline rehnumai cards', ur: 'آف لائن رہنمائی کارڈز' },
    road4: { en: 'Real facility data', rm: 'Asli facility data', ur: 'اصل سہولت ڈیٹا' },
    printTitle: { en: 'Visit summary - HealthBridge AI', rm: 'Visit summary - HealthBridge AI', ur: 'معائنہ خلاصہ - HealthBridge AI' },
    printDate: { en: 'Date and time', rm: 'Tareekh aur waqt', ur: 'تاریخ اور وقت' },
    printSymptoms: { en: 'Symptoms typed by patient', rm: 'Mareez ne jo alamaat likhin', ur: 'مریض نے جو علامات لکھیں' },
    printAnswers: { en: 'Answers', rm: 'Jawabat', ur: 'جوابات' },
    printRisk: { en: 'Risk level', rm: 'Risk level', ur: 'خطرے کا درجہ' },
    printNow: { en: 'What to do now', rm: 'Abhi kya karein', ur: 'ابھی کیا کریں' },
    printAvoid: { en: 'What not to do', rm: 'Kya na karein', ur: 'کیا نہ کریں' },
    printGo: { en: 'Where to go', rm: 'Kahan jayein', ur: 'کہاں جائیں' },
    printCarry: { en: 'What to carry', rm: 'Sath kya le jayein', ur: 'ساتھ کیا لے جائیں' },
    printSource: { en: 'Guideline source', rm: 'Guideline ka source', ur: 'گائیڈ لائن کا ذریعہ' },
    printFollow: { en: 'Follow-up', rm: 'Follow-up', ur: 'فالو اپ' },
    printWhy: { en: 'Reason for level', rm: 'Level ki wajah', ur: 'درجے کی وجہ' },
    printClose: { en: 'Close', rm: 'Band karein', ur: 'بند کریں' },
    printDoPrint: { en: 'Print / Save as PDF', rm: 'Print / PDF save karein', ur: 'پرنٹ / PDF محفوظ کریں' },
    printNote: {
      en: 'Guidance only - not a medical diagnosis or prescription.',
      rm: 'Sirf rehnumai - ye medical tashkhees ya nuskha nahi hai.',
      ur: 'صرف رہنمائی - یہ طبی تشخیص یا نسخہ نہیں ہے۔'
    },
    printSymptomsEmpty: { en: '(no text typed)', rm: '(koi text nahi likha)', ur: '(کوئی تحریر نہیں لکھی)' },
    printNoSource: { en: 'No guideline passage matched - no home advice given.', rm: 'Koi guideline match nahi hui - ghar ka mashwara nahi diya gaya.', ur: 'کوئی گائیڈ لائن مماثل نہیں ہوئی - گھریلو مشورہ نہیں دیا گیا۔' },
    labelAge: { en: 'Age group', rm: 'Umar ka group', ur: 'عمر کا گروپ' },
    labelDuration: { en: 'Duration', rm: 'Kitne din se', ur: 'کتنے دن سے' },
    labelSeverity: { en: 'Severity', rm: 'Shiddat', ur: 'شدت' },
    labelPregnant: { en: 'Pregnant', rm: 'Hamal', ur: 'حمل' },
    disclaimer: {
      en: 'This is guidance, not medical advice. In emergency, call 1122 or visit hospital immediately.',
      rm: 'Ye sirf rehnumai hai, medical mashwara nahi. Emergency mein 1122 par call karein ya foran hospital jayein.',
      ur: 'یہ صرف رہنمائی ہے، طبی مشورہ نہیں۔ ایمرجنسی میں 1122 پر کال کریں یا فوراً ہسپتال جائیں۔'
    }
  };
})();

/* ------------------------------------------------------------------
 * 7. Stitch-UI + PWA strings (English, Roman Urdu, Urdu)
 * ------------------------------------------------------------------ */
(function () {
  'use strict';
  var DATA = window.HB_DATA;
  var U = DATA.UI;

  /* overrides / refinements of earlier labels */
  U.pitch = {
    en: 'HealthBridge AI is not just a chatbot. It is a team of 6 AI agents that helps rural patients make the right decision at the right time: when to stay home, when to visit the BHU, and when to call emergency immediately.',
    rm: 'HealthBridge AI sirf ek chatbot nahi hai. Ye 6 AI agents ki team hai jo gaon ke mareez ko sahi waqt par sahi faisla lene mein madad deti hai: kab ghar par rehna hai, kab BHU jana hai, aur kab foran emergency ko call karna hai.',
    ur: 'HealthBridge AI صرف ایک چیٹ بوٹ نہیں ہے۔ یہ 6 AI ایجنٹس کی ٹیم ہے جو دیہی مریضوں کو صحیح وقت پر صحیح فیصلہ لینے میں مدد دیتی ہے: کب گھر پر رہنا ہے، کب BHU جانا ہے، اور کب فوراً ایمرجنسی کو کال کرنا ہے۔'
  };
  U.examplesLabel = { en: 'Or tap a full example:', rm: 'Ya poori misaal tap karein:', ur: 'یا مکمل مثال ٹیپ کریں:' };
  U.qAge = { en: 'Age group', rm: 'Umar', ur: 'عمر' };
  U.qDuration = { en: 'How many days?', rm: 'Kitne din se?', ur: 'کتنے دن سے؟' };
  U.qSeverity = { en: 'How severe is it?', rm: 'Takleef kitni hai?', ur: 'تکلیف کتنی ہے؟' };
  U.qPregnant = { en: 'Pregnant?', rm: 'Hamal?', ur: 'حاملہ؟' };
  U.checkNow = { en: 'Check now', rm: 'Check karein', ur: 'چیک کریں' };
  U.printBtn = { en: 'Save / Print Formal Report', rm: 'Formal report save / print karein', ur: 'رسمی رپورٹ محفوظ / پرنٹ کریں' };
  U.inputTitle = { en: 'Tell us how you feel', rm: 'Apni alamaat batayein', ur: 'اپنی علامات بتائیں' };

  var add = {
    /* header, hero, tiles */
    installPill: { en: 'Install', rm: 'Install', ur: 'انسٹال' },
    heroTitle: { en: 'What is bothering you?', rm: 'Aap ko kya takleef hai?', ur: 'آپ کو کیا تکلیف ہے؟' },
    heroSub: {
      en: 'Answer a few questions and 6 agents tell you whether to stay home, visit a BHU or RHC, or call 1122.',
      rm: 'Chand sawalon ke jawab dein; 6 agents batayenge: ghar par rahein, BHU ya RHC jayein, ya 1122 par call karein.',
      ur: 'چند سوالات کے جواب دیں؛ 6 ایجنٹس بتائیں گے: گھر پر رہیں، BHU یا RHC جائیں، یا 1122 پر کال کریں۔'
    },
    heroBadge: { en: 'Safe triage · guidance, not medical advice', rm: 'Mehfooz triage · rehnumai, medical mashwara nahi', ur: 'محفوظ ٹرائیج · رہنمائی، طبی مشورہ نہیں' },
    tileAgentsT: { en: '6 Agents', rm: '6 Agents', ur: '6 ایجنٹس' },
    tileAgentsS: { en: 'Check in order', rm: 'Tarteeb se', ur: 'ترتیب سے جانچ' },
    tileGpsT: { en: 'GPS + Map', rm: 'GPS, Map', ur: 'GPS + نقشہ' },
    tileGpsS: { en: 'BHU / RHC nearby', rm: 'Qareebi BHU/RHC', ur: 'قریبی BHU / RHC' },
    tileDeviceT: { en: 'On-Device', rm: 'Device par', ur: 'آپ کے ڈیوائس پر' },
    tileDeviceS: { en: 'Nothing stored', rm: 'Kuch save nahi', ur: 'کچھ محفوظ نہیں ہوتا' },
    /* install */
    installCardTitle: { en: 'Install HealthBridge AI', rm: 'HealthBridge AI install karein', ur: 'HealthBridge AI انسٹال کریں' },
    installCardText: {
      en: 'Add the app to your home screen. It opens offline after the first load.',
      rm: 'App ko home screen par add karein. Pehli load ke baad offline bhi khulti hai.',
      ur: 'ایپ کو ہوم اسکرین پر شامل کریں۔ پہلی بار کھلنے کے بعد آف لائن بھی کھلتی ہے۔'
    },
    installGetBtn: { en: 'Get App', rm: 'App lein', ur: 'ایپ حاصل کریں' },
    installHelpTitle: { en: 'Add HealthBridge AI to your home screen', rm: 'HealthBridge AI ko home screen par add karein', ur: 'HealthBridge AI کو ہوم اسکرین پر شامل کریں' },
    installHelpChrome: { en: 'On Chrome (Android)', rm: 'Chrome par (Android)', ur: 'Chrome پر (Android)' },
    installCh1: { en: 'Tap the three-dot menu in the browser.', rm: 'Browser mein teen nuqton wala menu tap karein.', ur: 'براؤزر میں تین نقطوں والا مینو ٹیپ کریں۔' },
    installCh2: { en: 'Tap "Install app" or "Add to Home screen".', rm: '"Install app" ya "Add to Home screen" par tap karein.', ur: '"Install app" یا "Add to Home screen" پر ٹیپ کریں۔' },
    installCh3: { en: 'Tap "Install" / "Add" to confirm. The app appears on your home screen.', rm: '"Install" / "Add" tap karke confirm karein. App home screen par aa jayegi.', ur: '"Install" / "Add" ٹیپ کر کے تصدیق کریں۔ ایپ ہوم اسکرین پر آ جائے گی۔' },
    installHelpIos: { en: 'On iPhone / iPad (Safari)', rm: 'iPhone / iPad par (Safari)', ur: 'iPhone / iPad پر (Safari)' },
    installIos1: { en: 'Tap the Share button (square with an arrow).', rm: 'Share button (teer wala dabba) tap karein.', ur: 'شیئر بٹن (تیر والا ڈبہ) ٹیپ کریں۔' },
    installIos2: { en: 'Scroll down and tap "Add to Home Screen".', rm: 'Neeche scroll karein aur "Add to Home Screen" tap karein.', ur: 'نیچے اسکرول کریں اور "Add to Home Screen" ٹیپ کریں۔' },
    installIos3: { en: 'Tap "Add". The app appears on your home screen.', rm: '"Add" tap karein. App home screen par aa jayegi.', ur: '"Add" ٹیپ کریں۔ ایپ ہوم اسکرین پر آ جائے گی۔' },
    installHelpNote: {
      en: 'On other browsers, open the browser menu and look for "Install app" or "Add to Home screen". If the app is already installed, open it from your home screen.',
      rm: 'Doosre browsers mein menu kholein aur "Install app" ya "Add to Home screen" dhoondein. Agar app install ho chuki hai to home screen se kholein.',
      ur: 'دوسرے براؤزرز میں مینو کھولیں اور "Install app" یا "Add to Home screen" تلاش کریں۔ اگر ایپ انسٹال ہو چکی ہے تو ہوم اسکرین سے کھولیں۔'
    },
    installHelpClose: { en: 'Close', rm: 'Band karein', ur: 'بند کریں' },
    /* location step */
    step1Tag: { en: 'Step 1', rm: 'Step 1', ur: 'مرحلہ 1' },
    step2Tag: { en: 'Step 2', rm: 'Step 2', ur: 'مرحلہ 2' },
    locTitle: { en: 'Your area (optional)', rm: 'Aap ka ilaqa (lazmi nahi)', ur: 'آپ کا علاقہ (اختیاری)' },
    locDesc: {
      en: 'Detect GPS or type a city to centre the map and see nearby BHU, RHC and hospital links. Your location stays on this device and is used only for this session.',
      rm: 'GPS detect karein ya shehar likhein taake naqsha aap ke ilaqe par ho aur qareebi BHU, RHC aur hospital ke link milein. Aap ki location isi device par rehti hai aur sirf isi session ke liye hai.',
      ur: 'GPS تلاش کریں یا شہر لکھیں تاکہ نقشہ آپ کے علاقے پر ہو اور قریبی BHU، RHC اور ہسپتال کے لنک ملیں۔ آپ کی لوکیشن اسی ڈیوائس پر رہتی ہے اور صرف اسی سیشن کے لیے ہے۔'
    },
    gpsBtn: { en: 'Detect GPS', rm: 'GPS detect karein', ur: 'GPS تلاش کریں' },
    cityPlaceholder: { en: 'Enter city (e.g. Larkana)', rm: 'Shehar likhein (maslan Larkana)', ur: 'شہر لکھیں (مثلاً لاڑکانہ)' },
    cityLabel: { en: 'City or town', rm: 'Shehar ya qasba', ur: 'شہر یا قصبہ' },
    cityUpdate: { en: 'Update', rm: 'Update', ur: 'اپ ڈیٹ' },
    locEmpty: {
      en: 'No area selected yet. Tap Detect GPS or type a city and tap Update to see the map and nearby facility links.',
      rm: 'Abhi koi ilaqa select nahi hua. GPS detect karein ya shehar likh kar Update dabayein taake naqsha aur qareebi facility links nazar aayein.',
      ur: 'ابھی کوئی علاقہ منتخب نہیں۔ GPS تلاش کریں یا شہر لکھ کر اپ ڈیٹ دبائیں تاکہ نقشہ اور قریبی سہولت کے لنک نظر آئیں۔'
    },
    locDetecting: { en: 'Detecting your location…', rm: 'Aap ki location detect ho rahi hai…', ur: 'آپ کی لوکیشن تلاش کی جا رہی ہے…' },
    locGpsOk: {
      en: 'Location detected: near {city}. The map is centred on your position for this session only; nothing is stored.',
      rm: 'Location mil gayi: {city} ke qareeb. Naqsha sirf isi session ke liye aap ki jagah par markaz hai; kuch save nahi hota.',
      ur: 'لوکیشن مل گئی: {city} کے قریب۔ نقشہ صرف اسی سیشن کے لیے آپ کی جگہ پر مرکوز ہے؛ کچھ محفوظ نہیں ہوتا۔'
    },
    locGpsDenied: {
      en: 'Location permission was blocked. Allow location from the browser site settings, or type a city and tap Update.',
      rm: 'Location ki ijazat band hai. Browser ki site settings se Allow karein, ya shehar likh kar Update dabayein.',
      ur: 'لوکیشن کی اجازت بند ہے۔ براؤزر کی سائٹ سیٹنگز سے Allow کریں، یا شہر لکھ کر اپ ڈیٹ دبائیں۔'
    },
    locGpsTimeout: {
      en: 'GPS took too long. Try again, or type a city and tap Update.',
      rm: 'GPS mein waqt zyada lag gaya. Dobara koshish karein, ya shehar likh kar Update dabayein.',
      ur: 'GPS میں وقت زیادہ لگ گیا۔ دوبارہ کوشش کریں، یا شہر لکھ کر اپ ڈیٹ دبائیں۔'
    },
    locGpsUnsupported: {
      en: 'GPS is not available on this browser. Type a city and tap Update.',
      rm: 'Is browser mein GPS nahi hai. Shehar likh kar Update dabayein.',
      ur: 'اس براؤزر میں GPS دستیاب نہیں۔ شہر لکھ کر اپ ڈیٹ دبائیں۔'
    },
    locUnknownCity: {
      en: 'Demo coordinates are available for these cities only: {list}. Type one of them and tap Update.',
      rm: 'Demo coordinates sirf in shehron ke liye hain: {list}. In mein se koi likh kar Update dabayein.',
      ur: 'ڈیمو کوآرڈینیٹس صرف ان شہروں کے لیے ہیں: {list}۔ ان میں سے کوئی لکھ کر اپ ڈیٹ دبائیں۔'
    },
    locEmptyCity: { en: 'Type a city name first, then tap Update.', rm: 'Pehle shehar ka naam likhein, phir Update dabayein.', ur: 'پہلے شہر کا نام لکھیں، پھر اپ ڈیٹ دبائیں۔' },
    locCityOk: {
      en: 'Map centred on {city}. The facility notes below use this area (demo data).',
      rm: 'Naqsha {city} par markaz hai. Neeche facility notes isi ilaqe ke hain (demo data).',
      ur: 'نقشہ {city} پر مرکوز ہے۔ نیچے سہولت نوٹس اسی علاقے کے ہیں (ڈیمو ڈیٹا)۔'
    },
    mapOffline: {
      en: 'You are offline, so the map is hidden. The facility details and search links below still work.',
      rm: 'Aap offline hain, is liye naqsha chhupa hai. Neeche facility tafseel aur search links phir bhi kaam karte hain.',
      ur: 'آپ آف لائن ہیں، اس لیے نقشہ چھپا ہے۔ نیچے سہولت تفصیل اور تلاش کے لنک پھر بھی کام کرتے ہیں۔'
    },
    mapTitle: { en: 'Map of {place}', rm: '{place} ka naqsha', ur: '{place} کا نقشہ' },
    nearBhu: { en: 'Nearest {type} (demo): {name} — approx. {km} km away', rm: 'Qareebi {type} (demo): {name} — taqreeban {km} km', ur: 'قریبی {type} (ڈیمو): {name} — تقریباً {km} کلومیٹر' },
    nearFarNote: {
      en: 'The demo facility list only covers the Jaranwala / Faisalabad area, so these distances are far. Ask locally for the nearest BHU, RHC or hospital.',
      rm: 'Demo facility list sirf Jaranwala / Faisalabad ilaqe ke liye hai, is liye ye distances zyada hain. Qareebi BHU, RHC ya hospital ka pata mahalay se poochein.',
      ur: 'ڈیمو سہولت فہرست صرف جرانوالہ / فیصل آباد علاقے کے لیے ہے، اس لیے یہ فاصلے زیادہ ہیں۔ قریبی BHU، RHC یا ہسپتال کا پتہ محلے سے پوچھیں۔'
    },
    nearHosp: { en: 'Nearest emergency hospital (demo): {name} — approx. {km} km away', rm: 'Qareebi emergency hospital (demo): {name} — taqreeban {km} km', ur: 'قریبی ایمرجنسی ہسپتال (ڈیمو): {name} — تقریباً {km} کلومیٹر' },
    nearFor: { en: 'Area shown: {place}', rm: 'Ilaqa: {place}', ur: 'علاقہ: {place}' },
    mapSearchBhu: { en: 'Search BHU / RHC near {place}', rm: '{place} ke qareeb BHU / RHC dhoondein', ur: '{place} کے قریب BHU / RHC تلاش کریں' },
    mapSearchHosp: { en: 'Search emergency hospitals near {place}', rm: '{place} ke qareeb emergency hospital dhoondein', ur: '{place} کے قریب ایمرجنسی ہسپتال تلاش کریں' },
    gpsNear: { en: 'Near {city}', rm: '{city} ke qareeb', ur: '{city} کے قریب' },
    gpsLabel: { en: 'Your location', rm: 'Aap ki location', ur: 'آپ کی لوکیشن' }
  };
  Object.keys(add).forEach(function (k) { U[k] = add[k]; });
})();

/* Stitch-UI + PWA strings, part 2: step 2, stale guard, result and report additions */
(function () {
  'use strict';
  var DATA = window.HB_DATA;
  var U = DATA.UI;
  var add = {
    symLabel: { en: 'Tap a symptom to add it:', rm: 'Alamaat par tap karein:', ur: 'علامات پر ٹیپ کریں:' },
    staleNotice: {
      en: 'Symptoms, answers or area changed. Tap Check now for a fresh result.',
      rm: 'Alamaat, jawab ya ilaqa badal gaya hai. Naya result ke liye Check karein dabayein.',
      ur: 'علامات، جواب یا علاقہ بدل گیا ہے۔ نئے نتیجے کے لیے چیک کریں دبائیں۔'
    },
    aiCardTitle: { en: 'AI intake', rm: 'AI intake', ur: 'AI انٹیک' },
    aiCardOffline: {
      en: 'The AI layer is not reachable, so the dictionary intake was used. Every flow still works.',
      rm: 'AI layer tak nahi pohancha, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'آئی لیئر تک رسائی نہیں ہوئی، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiBadgeOn: { en: 'AI layer on', rm: 'AI layer on', ur: 'AI لیئر آن' },
    aiBadgeOff: { en: 'Dictionary mode', rm: 'Dictionary mode', ur: 'ڈکشنری موڈ' },
    aiCardNote: {
      en: 'The AI only helps understand the words. Risk level, guidance and referral come from fixed rules.',
      rm: 'AI sirf alfaaz samajhne mein madad karta hai. Risk level, rehnumai aur referral fixed rules se aate hain.',
      ur: 'AI صرف الفاظ سمجھنے میں مدد کرتا ہے۔ خطرے کا درجہ، رہنمائی اور ریفرل مقررہ اصولوں سے آتے ہیں۔'
    },
    aiCardTags: { en: 'Tags', rm: 'Tags', ur: 'ٹیگز' },
    bigCallText: { en: 'Call 1122 now', rm: 'Abhi 1122 par call karein', ur: 'ابھی 1122 پر کال کریں' },
    bigCallSub: {
      en: 'Emergency — tap to call. Then go to the nearest THQ or DHQ hospital.',
      rm: 'Emergency — tap karke call karein. Phir qareebi THQ ya DHQ hospital jayein.',
      ur: 'ایمرجنسی — ٹیپ کر کے کال کریں۔ پھر قریبی THQ یا DHQ ہسپتال جائیں۔'
    },
    shareBtn: { en: 'Share', rm: 'Share', ur: 'شیئر' },
    shareCopied: { en: 'Summary copied to clipboard.', rm: 'Summary clipboard par copy ho gayi.', ur: 'خلاصہ کلپ بورڈ پر کاپی ہو گیا۔' },
    shareFailed: { en: 'Sharing is not available here. Use Save / Print Formal Report.', rm: 'Yahan share available nahi. Save / Print Formal Report istemal karein.', ur: 'یہاں شیئر دستیاب نہیں۔ Save / Print Formal Report استعمال کریں۔' },
    facilityForCity: { en: 'Demo facility data for {place}', rm: 'Demo facility data: {place}', ur: 'ڈیمو سہولت ڈیٹا: {place}' },
    reportNameLabel: { en: 'Patient name (optional, stays on this device)', rm: 'Mareez ka naam (lazmi nahi, isi device par rehta hai)', ur: 'مریض کا نام (اختیاری، اسی ڈیوائس پر رہتا ہے)' },
    reportNamePlaceholder: { en: 'Type a name to print', rm: 'Print ke liye naam likhein', ur: 'پرنٹ کے لیے نام لکھیں' },
    printName: { en: 'Patient', rm: 'Mareez', ur: 'مریض' },
    printPlace: { en: 'City / area', rm: 'Shehar / ilaqa', ur: 'شہر / علاقہ' },
    printPlaceNone: { en: 'Not entered', rm: 'Nahi likha', ur: 'درج نہیں' },
    printAI: { en: 'AI summary', rm: 'AI ka khulasa', ur: 'AI کا خلاصہ' },
    printAINone: { en: 'Offline dictionary mode (no AI summary)', rm: 'Offline dictionary mode (AI khulasa nahi)', ur: 'آف لائن ڈکشنری موڈ (AI خلاصہ نہیں)' }
  };
  Object.keys(add).forEach(function (k) { U[k] = add[k]; });
})();

/* Voice input + send button strings (English, Roman Urdu, Urdu) */
(function () {
  'use strict';
  var DATA = window.HB_DATA;
  var U = DATA.UI;
  var add = {
    sendBtnLabel: { en: 'Check symptoms', rm: 'Alamaat check karein', ur: 'علامات چیک کریں' },
    micChecking: { en: 'Checking microphone…', rm: 'Microphone check ho raha hai…', ur: 'مائیکروفون چیک ہو رہا ہے…' },
    micListening: {
      en: 'Listening… tap the mic again or wait 4 seconds to stop.',
      rm: 'Sun rahe hain… rokne ke liye mic par dobara tap karein ya 4 second rukein.',
      ur: 'سن رہے ہیں… روکنے کے لیے مائیک پر دوبارہ ٹیپ کریں یا 4 سیکنڈ رکیں۔'
    },
    voiceStop: { en: 'Stop', rm: 'Rok dein', ur: 'روکیں' },
    micErrNotAllowed: {
      en: 'Microphone permission is blocked. Allow the microphone from the address bar (site settings) and tap the mic again. Typing still works.',
      rm: 'Microphone ki ijazat band hai. Address bar (site settings) se microphone Allow karein aur mic par dobara tap karein. Likh kar bhi bhej sakte hain.',
      ur: 'مائیکروفون کی اجازت بند ہے۔ ایڈریس بار (سائٹ سیٹنگز) سے مائیکروفون Allow کریں اور مائیک پر دوبارہ ٹیپ کریں۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micErrNoMic: {
      en: 'No microphone was found. Check that a microphone is connected and allowed, then tap the mic again. Typing still works.',
      rm: 'Koi microphone nahi mila. Check karein ke microphone laga hua aur allowed hai, phir mic par dobara tap karein. Likh kar bhi bhej sakte hain.',
      ur: 'کوئی مائیکروفون نہیں ملا۔ چیک کریں کہ مائیکروفون لگا ہوا اور اجازت یافتہ ہے، پھر مائیک پر دوبارہ ٹیپ کریں۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micErrNetwork: {
      en: 'This browser could not reach the speech service. Voice works best in Chrome on a phone or laptop. Typing still works.',
      rm: 'Ye browser speech service tak nahi pohanch saka. Voice Chrome (phone ya laptop) par behtareen chalti hai. Likh kar bhi bhej sakte hain.',
      ur: 'یہ براؤزر اسپیچ سروس تک نہیں پہنچ سکا۔ وائس Chrome (فون یا لیپ ٹاپ) پر بہترین چلتی ہے۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micErrBrave: {
      en: 'Brave blocks the browser speech service, so voice cannot work here. Open this site in Chrome on a phone or laptop to use voice. Typing still works.',
      rm: 'Brave browser speech service ko block karta hai, is liye yahan voice nahi chal sakti. Voice ke liye site Chrome (phone ya laptop) mein kholein. Likh kar bhi bhej sakte hain.',
      ur: 'Brave براؤزر اسپیچ سروس کو بلاک کرتا ہے، اس لیے یہاں وائس نہیں چل سکتی۔ وائس کے لیے سائٹ Chrome (فون یا لیپ ٹاپ) میں کھولیں۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micNoSpeech: {
      en: 'Nothing was heard. Speak closer to the microphone and tap the mic again. Typing still works.',
      rm: 'Kuch sunai nahi diya. Microphone ke qareeb bol kar mic par dobara tap karein. Likh kar bhi bhej sakte hain.',
      ur: 'کچھ سنائی نہیں دیا۔ مائیکروفون کے قریب بول کر مائیک پر دوبارہ ٹیپ کریں۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micErrLang: {
      en: 'Speech recognition does not support this language in this browser. Typing still works.',
      rm: 'Is browser mein is zaban ki speech recognition support nahi hai. Likh kar bhi bhej sakte hain.',
      ur: 'اس براؤزر میں اس زبان کی اسپیچ ریکگنیشن دستیاب نہیں۔ لکھ کر بھی بھیج سکتے ہیں۔'
    },
    micErr: {
      en: 'Voice could not start on this browser. Type your symptoms instead.',
      rm: 'Is browser par voice shuru nahi ho saki. Alamaat likh dein.',
      ur: 'اس براؤزر پر وائس شروع نہیں ہو سکی۔ علامات لکھ دیں۔'
    },
    micHeard: {
      en: 'Voice added. Tap the green send button to check.',
      rm: 'Voice add ho gayi. Check karne ke liye hara send button dabayein.',
      ur: 'وائس شامل ہو گئی۔ چیک کرنے کے لیے سبز سینڈ بٹن دبائیں۔'
    },
    privacy: {
      en: 'Your health details stay on this device and are not shared. Voice uses the browser\'s speech recognition, which may send audio to the browser vendor\'s service.',
      rm: 'Aap ki sehat ki maloomat isi device par rehti hai aur kisi ke sath share nahi hoti. Voice browser ki speech recognition use karti hai, jo audio browser banane wale ki service par bhej sakti hai.',
      ur: 'آپ کی صحت کی معلومات اسی ڈیوائس پر رہتی ہے اور کسی کے ساتھ شیئر نہیں ہوتیں۔ وائس براؤزر کی اسپیچ ریکگنیشن استعمال کرتی ہے، جو آڈیو براؤزر کمپنی کی سروس پر بھیج سکتی ہے۔'
    }
  };
  Object.keys(add).forEach(function (k) { U[k] = add[k]; });
})();

/* Area selector demo data (English, Roman Urdu, Urdu)
 * Per-area DEMO facilities: every name, distance and opening hour below is a placeholder for demonstration,
 * not a real facility record. Distances are small on purpose (approx. km from the city centre).
 */
(function () {
  'use strict';
  var DATA = window.HB_DATA;
  var U = DATA.UI;

  /* One demo area entry per city in DATA.CITIES. bhuKm / rhcKm / hospKm are demo estimates from the city centre. */
  DATA.AREAS = {
    faisalabad: { bhuKm: 3.5, rhcKm: 9, hospType: 'DHQ', hospKm: 2.5 },
    jaranwala: { bhuKm: 2.5, rhcKm: 7, hospType: 'THQ', hospKm: 1.5 },
    lahore: { bhuKm: 4, rhcKm: 11, hospType: 'DHQ', hospKm: 3 },
    karachi: { bhuKm: 3, rhcKm: 8.5, hospType: 'DHQ', hospKm: 2 },
    islamabad: { bhuKm: 3.5, rhcKm: 10, hospType: 'DHQ', hospKm: 3 },
    rawalpindi: { bhuKm: 3, rhcKm: 9, hospType: 'DHQ', hospKm: 2.5 },
    multan: { bhuKm: 3, rhcKm: 8, hospType: 'DHQ', hospKm: 2.5 },
    larkana: { bhuKm: 2.5, rhcKm: 6.5, hospType: 'THQ', hospKm: 2 },
    sukkur: { bhuKm: 2.5, rhcKm: 7, hospType: 'THQ', hospKm: 2 },
    hyderabad: { bhuKm: 3, rhcKm: 8, hospType: 'DHQ', hospKm: 2.5 },
    peshawar: { bhuKm: 3.5, rhcKm: 9, hospType: 'DHQ', hospKm: 3 },
    quetta: { bhuKm: 3.5, rhcKm: 10, hospType: 'DHQ', hospKm: 3 },
    gujranwala: { bhuKm: 3, rhcKm: 8.5, hospType: 'DHQ', hospKm: 2.5 },
    sialkot: { bhuKm: 3, rhcKm: 8, hospType: 'DHQ', hospKm: 2.5 },
    bahawalpur: { bhuKm: 3, rhcKm: 9, hospType: 'DHQ', hospKm: 2.5 },
    sargodha: { bhuKm: 3, rhcKm: 8, hospType: 'DHQ', hospKm: 2.5 },
    sahiwal: { bhuKm: 3, rhcKm: 8, hospType: 'DHQ', hospKm: 2.5 },
    okara: { bhuKm: 2.5, rhcKm: 7, hospType: 'THQ', hospKm: 2 },
    sheikhupura: { bhuKm: 2.5, rhcKm: 7.5, hospType: 'THQ', hospKm: 2 },
    tobateksingh: { bhuKm: 2.5, rhcKm: 7, hospType: 'THQ', hospKm: 2 }
  };

  var add = {
    locDesc: {
      en: 'Detect GPS, type a city, or pick a demo area to centre the map. Each demo area has sample BHU, RHC and hospital entries (placeholder names). Your location stays on this device and is used only for this session.',
      rm: 'GPS detect karein, shehar likhein ya demo ilaqa chunein taake naqsha us area par ho. Har demo ilaqe mein BHU, RHC aur hospital ke namoona entries hain (naam sirf placeholders hain). Aap ki location isi device par rehti hai aur sirf isi session ke liye hai.',
      ur: 'GPS تلاش کریں، شہر لکھیں یا ڈیمو علاقہ منتخب کریں تاکہ نقشہ اسی علاقے پر ہو۔ ہر ڈیمو علاقے میں BHU، RHC اور ہسپتال کے نمونہ اندراجات ہیں (نام صرف نمونے ہیں)۔ آپ کی لوکیشن اسی ڈیوائس پر رہتی ہے اور صرف اسی سیشن کے لیے ہے۔'
    },
    locEmpty: {
      en: 'No area selected yet. Tap Detect GPS, pick a demo area from the list, or type a city and tap Update to see the map and the demo facility notes.',
      rm: 'Abhi koi ilaqa select nahi hua. GPS detect karein, list se demo ilaqa chunein, ya shehar likh kar Update dabayein taake naqsha aur demo facility notes nazar aayein.',
      ur: 'ابھی کوئی علاقہ منتخب نہیں۔ GPS تلاش کریں، فہرست سے ڈیمو علاقہ منتخب کریں، یا شہر لکھ کر اپ ڈیٹ دبائیں تاکہ نقشہ اور ڈیمو سہولت نوٹس نظر آئیں۔'
    },
    areaPickLabel: { en: 'Or pick a demo area', rm: 'Ya demo ilaqa chunein', ur: 'یا ڈیمو علاقہ منتخب کریں' },
    areaPickPlaceholder: { en: 'Select an area (demo list)', rm: 'Ilaqa chunein (demo list)', ur: 'علاقہ منتخب کریں (ڈیمو فہرست)' },
    areaPickNone: { en: 'No area selected', rm: 'Koi ilaqa select nahi', ur: 'کوئی علاقہ منتخب نہیں' },
    areaNameBhu: { en: 'Demo BHU, {city} (sample)', rm: 'Demo BHU, {city} (namoona)', ur: 'ڈیمو BHU، {city} (نمونہ)' },
    areaNameRhc: { en: 'Demo RHC, {city} (sample)', rm: 'Demo RHC, {city} (namoona)', ur: 'ڈیمو RHC، {city} (نمونہ)' },
    areaNameThq: { en: 'Demo THQ Hospital, {city} (sample)', rm: 'Demo THQ Hospital, {city} (namoona)', ur: 'ڈیمو THQ ہسپتال، {city} (نمونہ)' },
    areaNameDhq: { en: 'Demo DHQ Hospital, {city} (sample)', rm: 'Demo DHQ Hospital, {city} (namoona)', ur: 'ڈیمو DHQ ہسپتال، {city} (نمونہ)' },
    hoursBhu: { en: 'Demo hours: 8:00 am to 2:00 pm (sample only)', rm: 'Demo hours: subah 8 se dopehar 2 baje tak (sirf namoona)', ur: 'ڈیمو اوقات: صبح 8 سے دوپہر 2 بجے تک (صرف نمونہ)' },
    hoursRhc: { en: 'Demo hours: 8:00 am to 2:00 pm (sample only)', rm: 'Demo hours: subah 8 se dopehar 2 baje tak (sirf namoona)', ur: 'ڈیمو اوقات: صبح 8 سے دوپہر 2 بجے تک (صرف نمونہ)' },
    hoursHosp: { en: 'Demo hours: open 24 hours (sample only)', rm: 'Demo hours: 24 ghante khula (sirf namoona)', ur: 'ڈیمو اوقات: چوبیس گھنٹے کھلا (صرف نمونہ)' },
    areaFacilitySub: {
      en: 'Approx. {km} km from {city} centre (demo estimate)',
      rm: 'Taqreeban {city} centre se {km} km (demo andaza)',
      ur: 'تقریباً {city} کے مرکز سے {km} کلومیٹر (ڈیمو تخمینہ)'
    },
    nearBhu: {
      en: 'Nearest {type} (demo): {name} — approx. {km} km from the city centre',
      rm: 'Qareebi {type} (demo): {name} — city centre se taqreeban {km} km',
      ur: 'قریبی {type} (ڈیمو): {name} — شہر کے مرکز سے تقریباً {km} کلومیٹر'
    },
    nearHosp: {
      en: 'Nearest emergency hospital (demo): {name} — approx. {km} km from the city centre',
      rm: 'Qareebi emergency hospital (demo): {name} — city centre se taqreeban {km} km',
      ur: 'قریبی ایمرجنسی ہسپتال (ڈیمو): {name} — شہر کے مرکز سے تقریباً {km} کلومیٹر'
    },
    nearAreaNote: {
      en: 'Demo distances are rough straight-line estimates from the city centre, not travel distances or a real facility list.',
      rm: 'Demo distances city centre se andaze ka seedha faasla hain, safar ka faasla ya asli facility list nahi.',
      ur: 'ڈیمو فاصلے شہر کے مرکز سے اندازے کا سیدھا فاصلہ ہیں، سفر کا فاصلہ یا اصل سہولت فہرست نہیں۔'
    },
    nearGeneric: {
      en: 'No demo facility data for this place. Nearest BHU / RHC or emergency hospital: ask locally, or use the search links below (results are not verified).',
      rm: 'Is jagah ke liye demo facility data nahi hai. Qareebi BHU / RHC ya emergency hospital: mahalay se poochein, ya neeche diye search links istemal karein (nateeje verify nahi hain).',
      ur: 'اس جگہ کے لیے ڈیمو سہولت ڈیٹا نہیں ہے۔ قریبی BHU / RHC یا ایمرجنسی ہسپتال: مقامی طور پر پوچھیں، یا نیچے دیے تلاش کے لنک استعمال کریں (نتائج کی تصدیق نہیں ہوتی)۔'
    },
    nearFor: {
      en: 'Area shown: {place}',
      rm: 'Ilaqa: {place}',
      ur: 'علاقہ: {place}'
    },
    locUnknownCity: {
      en: 'No demo area matches "{place}". The search links below look for BHU / RHC and emergency hospitals near "{place}" (results are not verified). Pick a demo area from the list, or type another city and tap Update.',
      rm: '"{place}" kisi demo ilaqe se match nahi karta. Neeche diye search links "{place}" ke qareeb BHU / RHC aur emergency hospital dhoondte hain (nateeje verify nahi hain). List se demo ilaqa chunein, ya doosra shehar likh kar Update dabayein.',
      ur: '"{place}" کسی ڈیمو علاقے سے مماثل نہیں۔ نیچے دیے تلاش کے لنک "{place}" کے قریب BHU / RHC اور ایمرجنسی ہسپتال ڈھونڈتے ہیں (نتائج کی تصدیق نہیں ہوتی)۔ فہرست سے ڈیمو علاقہ منتخب کریں، یا دوسرا شہر لکھ کر اپ ڈیٹ دبائیں۔'
    },
    locGpsFar: {
      en: 'Location detected, but it is not near any demo area. The map is centred on your position; for nearby care ask locally or use the search links below (results are not verified).',
      rm: 'Location mil gayi, lekin ye kisi demo ilaqe ke qareeb nahi hai. Naqsha aap ki jagah par markaz hai; qareebi ilaaj ke liye mahalay se poochein ya neeche diye search links istemal karein (nateeje verify nahi hain).',
      ur: 'لوکیشن مل گئی، لیکن یہ کسی ڈیمو علاقے کے قریب نہیں۔ نقشہ آپ کی جگہ پر مرکوز ہے؛ قریبی علاج کے لیے مقامی طور پر پوچھیں یا نیچے دیے تلاش کے لنک استعمال کریں (نتائج کی تصدیق نہیں ہوتی)۔'
    },
    genericBhuName: { en: 'BHU (nearest Basic Health Unit)', rm: 'BHU (qareebi Basic Health Unit)', ur: 'BHU (قریبی بنیادی مرکز صحت)' },
    genericRhcName: { en: 'RHC (nearest Rural Health Centre)', rm: 'RHC (qareebi Rural Health Centre)', ur: 'RHC (قریبی دیہی مرکز صحت)' },
    genericHospName: { en: 'THQ or DHQ hospital (nearest)', rm: 'THQ ya DHQ hospital (qareebi)', ur: 'THQ یا DHQ ہسپتال (قریبی)' },
    genericFacilityNote: {
      en: 'Ask locally for the nearest facility, or pick a demo area in Step 1 for demo facility names and distances.',
      rm: 'Qareebi facility ka pata mahalay se poochein, ya Step 1 mein demo ilaqa chunein taake demo facility naam aur distance milein.',
      ur: 'قریبی سہولت کا پتہ مقامی طور پر پوچھیں، یا مرحلہ 1 میں ڈیمو علاقہ منتخب کریں تاکہ ڈیمو سہولت کے نام اور فاصلے ملیں۔'
    },
    facilityForUnknown: { en: 'Nearest facilities for {place} (no demo data for this place — ask locally)', rm: '{place} ke liye qareebi facilities (is jagah ka demo data nahi — mahalay se poochein)', ur: '{place} کے لیے قریبی سہولتیں (اس جگہ کا ڈیمو ڈیٹا نہیں — مقامی طور پر پوچھیں)' },
    installHelpNoteNative: {
      en: 'If tapping Install did not open Chrome\'s own install dialog, use the Chrome menu steps above. If Chrome shows "Open app", the app is already installed.',
      rm: 'Agar Install dabane par Chrome ka apna install dialog na khule to oopar diye Chrome menu wale steps istemal karein. Agar Chrome "Open app" dikhaye to app pehle se install hai.',
      ur: 'اگر Install دبانے پر Chrome کا اپنا انسٹال ڈائیلاگ نہ کھلے تو اوپر دیے Chrome مینو والے مراحل استعمال کریں۔ اگر Chrome "Open app" دکھائے تو ایپ پہلے سے انسٹال ہے۔'
    }
  };
  Object.keys(add).forEach(function (k) { U[k] = add[k]; });
})();

/* Round-2 polish: complete the remaining English words in Roman Urdu / Urdu, colour words in Urdu,
 * specific AI fallback reasons, the map fallback link and the print hint. */
(function () {
  'use strict';
  var U = window.HB_DATA.UI;
  var add = {
    installPill: { rm: 'Install karein' },
    cityUpdate: { rm: 'Update karein' },
    step1Tag: { rm: 'Qadam 1' },
    step2Tag: { rm: 'Qadam 2' },
    roadmapTitle: { rm: 'Agla plan' },
    answerHint: {
      ur: 'ہر قطار میں ایک جواب ٹیپ کریں۔ اگر کوئی جواب نہ ہو تو HealthBridge زیادہ محفوظ درجہ (کم از کم پیلا) چنتا ہے۔'
    },
    out_rag_none: {
      ur: 'کوئی گائیڈ لائن مماثل نہیں -> محفوظ درجہ پیلا (BHU)'
    },
    follow24: {
      ur: '24 گھنٹے بعد: اگر بہتر نہ ہو یا خراب ہو تو BHU یا RHC جائیں (سرخ ہو تو ہسپتال)۔'
    },
    afterWorseGY: {
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ درجہ سبز سے پیلا کر دیا گیا۔ آج ہی BHU یا RHC جائیں۔'
    },
    afterWorseYR: {
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ درجہ پیلا سے سرخ کر دیا گیا۔ ابھی 1122 پر کال کریں اور قریبی THQ یا DHQ ہسپتال جائیں۔'
    },
    afterWorseRR: {
      ur: 'فالو اپ (ڈیمو): آپ نے کہا خراب۔ یہ پہلے سے سرخ ہے۔ ابھی 1122 پر کال کریں اور انتظار نہ کریں۔'
    },
    mapOpenLink: {
      en: 'Open a bigger map of {place} (OpenStreetMap)',
      rm: '{place} ka bara naqsha kholein (OpenStreetMap)',
      ur: '{place} کا بڑا نقشہ کھولیں (OpenStreetMap)'
    },
    printHint: {
      en: 'Opens your browser\'s print dialog. If it does not appear, use your browser menu → Print (Ctrl+P / Cmd+P). This report stays open.',
      rm: 'Aap ke browser ka print dialog khulega. Agar na aaye to browser menu → Print (Ctrl+P / Cmd+P) istemal karein. Ye report khuli rahegi.',
      ur: 'آپ کے براؤزر کا پرنٹ ڈائیلاگ کھلے گا۔ اگر نہ آئے تو براؤزر مینو → پرنٹ (Ctrl+P / Cmd+P) استعمال کریں۔ یہ رپورٹ کھلی رہے گی۔'
    },
    aiCardOff_rate_limited: {
      en: 'The AI layer was rate-limited by the provider, so the dictionary intake was used. Every flow still works.',
      rm: 'Provider ne AI layer ko rate-limit kiya, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'پروائیڈر نے AI لیئر کو ریٹ لیمٹ کیا، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_timeout: {
      en: 'The AI layer took too long to answer, so the dictionary intake was used. Every flow still works.',
      rm: 'AI layer ka jawab der ho gaya, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'AI لیئر کا جواب دیر ہو گیا، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_unreachable: {
      en: 'The AI layer could not be reached, so the dictionary intake was used. Every flow still works.',
      rm: 'AI layer tak nahi pohancha, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'AI لیئر تک رسائی نہیں ہوئی، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_server_error: {
      en: 'The AI provider had a temporary error, so the dictionary intake was used. Every flow still works.',
      rm: 'AI provider mein awqati masla tha, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'AI پروائیڈر میں عارضی خرابی تھی، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_invalid_output: {
      en: 'The AI reply was not usable, so the dictionary intake was used. Every flow still works.',
      rm: 'AI ka jawab istemal ke qabil nahi tha, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'AI کا جواب قابلِ استعمال نہیں تھا، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_upstream_rejected: {
      en: 'The AI layer is not available on this deployment right now, so the dictionary intake was used. Every flow still works.',
      rm: 'Is deployment par AI layer abhi available nahi hai, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'اس ڈیپلائیمنٹ پر AI لیئر ابھی دستیاب نہیں، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_not_configured: {
      en: 'The AI layer is not set up on this deployment, so the dictionary intake was used. Every flow still works.',
      rm: 'Is deployment par AI layer setup nahi hai, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'اس ڈیپلائیمنٹ پر AI لیئر سیٹ اپ نہیں، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    },
    aiCardOff_offline: {
      en: 'You are offline, so the dictionary intake was used. Every flow still works.',
      rm: 'Aap offline hain, is liye dictionary intake use hui. Har flow phir bhi kaam karta hai.',
      ur: 'آپ آف لائن ہیں، اس لیے ڈکشنری انٹیک استعمال ہوا۔ ہر فلو پھر بھی کام کرتا ہے۔'
    }
  };
  Object.keys(add).forEach(function (k) {
    U[k] = Object.assign({}, U[k] || {}, add[k]);
  });
})();

/* Real OpenStreetMap facility lookup, Google Maps map/directions and privacy disclosures (en / rm / ur) */
(function () {
  'use strict';
  var DATA = window.HB_DATA;
  var U = DATA.UI;
  var add = {
    privacy: {
      en: 'Your health details stay on this device and are not shared. Optional location coordinates are sent only to OpenStreetMap (Overpass/Nominatim lookup and map tiles) and Google Maps for the map and nearby facilities you request; our code does not store or log them. Voice uses the browser\'s speech recognition, which may send audio to the browser vendor\'s service.',
      rm: 'Aap ki sehat ki maloomat isi device par rehti hai aur kisi ke sath share nahi hoti. Location ke coordinates sirf OpenStreetMap (Overpass/Nominatim lookup aur map tiles) aur Google Maps ko bheje jate hain taake aap ka manga hua naqsha aur qareebi facilities mil sakein; hamara code unhein save ya log nahi karta. Voice browser ki speech recognition use karti hai, jo audio browser banane wale ki service par bhej sakti hai.',
      ur: 'آپ کی صحت کی معلومات اسی ڈیوائس پر رہتی ہے اور کسی کے ساتھ شیئر نہیں ہوتیں۔ اختیاری لوکیشن کوآرڈینیٹس صرف OpenStreetMap (Overpass/Nominatim تلاش اور نقشہ ٹائلز) اور Google Maps کو بھیجے جاتے ہیں تاکہ آپ کا مطلوبہ نقشہ اور قریبی سہولتیں مل سکیں؛ ہمارا کوڈ انہیں محفوظ یا لاگ نہیں کرتا۔ وائس براؤزر کی اسپیچ ریکگنیشن استعمال کرتی ہے، جو آڈیو براؤزر کمپنی کی سروس پر بھیج سکتی ہے۔'
    },
    locDesc: {
      en: 'Detect GPS, type a city, or pick a demo area to centre the map. When online, the app looks up real nearby facilities on OpenStreetMap (one lookup per location, coordinates only); if that fails or is empty, labelled demo facility entries are shown instead. Your location stays in memory for this session only and is shared only with the map and facility services you request.',
      rm: 'GPS detect karein, shehar likhein ya demo ilaqa chunein taake naqsha us area par ho. Online hone par app OpenStreetMap par asli qareebi facilities dhoondti hai (har location ke liye ek lookup, sirf coordinates); agar ye fail ho ya khali ho to labelled demo facility entries dikhayi jati hain. Aap ki location sirf isi session ke liye memory mein rehti hai aur sirf un map aur facility services ke sath share hoti hai jo aap mangte hain.',
      ur: 'GPS تلاش کریں، شہر لکھیں یا ڈیمو علاقہ منتخب کریں تاکہ نقشہ اسی علاقے پر ہو۔ آن لائن ہونے پر ایپ OpenStreetMap سے اصل قریبی سہولتیں ڈھونڈتی ہے (ہر لوکیشن کے لیے ایک تلاش، صرف کوآرڈینیٹس)؛ اگر یہ ناکام ہو یا خالی ہو تو لیبل والے ڈیمو سہولت اندراجات دکھائے جاتے ہیں۔ آپ کی لوکیشن صرف اسی سیشن کے لیے میموری میں رہتی ہے اور صرف ان نقشہ اور سہولت سروسز کے ساتھ شیئر ہوتی ہے جو آپ طلب کرتے ہیں۔'
    },
    locCityOk: {
      en: 'Map centred on {city}. When online, nearby facilities come from OpenStreetMap; demo data is used only as a labelled fallback.',
      rm: 'Naqsha {city} par markaz hai. Online hone par qareebi facilities OpenStreetMap se aati hain; demo data sirf labelled fallback ke tor par use hota hai.',
      ur: 'نقشہ {city} پر مرکوز ہے۔ آن لائن ہونے پر قریبی سہولتیں OpenStreetMap سے آتی ہیں؛ ڈیمو ڈیٹا صرف لیبل والے متبادل کے طور پر استعمال ہوتا ہے۔'
    },
    locGpsFar: {
      en: 'Location detected, but it is not near any demo area. The map is centred on your position and nearby facilities are looked up on OpenStreetMap; if the lookup fails, ask locally or use the search links below (results are not verified).',
      rm: 'Location mil gayi, lekin ye kisi demo ilaqe ke qareeb nahi hai. Naqsha aap ki jagah par markaz hai aur qareebi facilities OpenStreetMap par dhoondi jati hain; agar lookup fail ho to mahalay se poochein ya neeche diye search links istemal karein (nateeje verify nahi hain).',
      ur: 'لوکیشن مل گئی، لیکن یہ کسی ڈیمو علاقے کے قریب نہیں۔ نقشہ آپ کی جگہ پر مرکوز ہے اور قریبی سہولتیں OpenStreetMap پر ڈھونڈی جاتی ہیں؛ اگر تلاش ناکام ہو تو مقامی طور پر پوچھیں یا نیچے دیے تلاش کے لنک استعمال کریں (نتائج کی تصدیق نہیں ہوتی)۔'
    },
    mapTabGoogle: { en: 'Google Maps', rm: 'Google Maps', ur: 'Google Maps' },
    mapTabOsm: { en: 'OpenStreetMap', rm: 'OpenStreetMap', ur: 'OpenStreetMap' },
    mapGoogleFallbackNote: {
      en: 'Google Maps did not load, so the OpenStreetMap map is shown instead.',
      rm: 'Google Maps load nahi hua, is liye OpenStreetMap ka naqsha dikhaya ja raha hai.',
      ur: 'Google Maps لوڈ نہیں ہوا، اس لیے OpenStreetMap کا نقشہ دکھایا جا رہا ہے۔'
    },
    nearRealLoading: {
      en: 'Looking up real nearby facilities on OpenStreetMap…',
      rm: 'OpenStreetMap par asli qareebi facilities dhoondi ja rahi hain…',
      ur: 'OpenStreetMap پر اصل قریبی سہولتیں ڈھونڈی جا رہی ہیں…'
    },
    facilityDataSourceOsm: {
      en: 'Facility data: OpenStreetMap contributors',
      rm: 'Facility data: OpenStreetMap contributors',
      ur: 'سہولت ڈیٹا: OpenStreetMap contributors'
    },
    realFacilityNote: {
      en: 'Real OpenStreetMap data may be incomplete or out of date. Verify before travelling.',
      rm: 'Asli OpenStreetMap data adhoora ya purana ho sakta hai. Safar se pehle tasdeeq karein.',
      ur: 'اصل OpenStreetMap ڈیٹا ادھورا یا پرانا ہو سکتا ہے۔ سفر سے پہلے تصدیق کریں۔'
    },
    facilityAreaReal: {
      en: 'approx. {km} km straight-line from the selected point',
      rm: 'chuni gayi jagah se taqreeban {km} km seedha faasla',
      ur: 'منتخب جگہ سے تقریباً {km} کلومیٹر سیدھا فاصلہ'
    },
    osmHours: {
      en: 'OSM hours: {hours}',
      rm: 'OSM hours: {hours}',
      ur: 'OSM اوقات: {hours}'
    },
    directions: { en: 'Directions', rm: 'Directions', ur: 'راستہ دیکھیں' },
    facilityForReal: {
      en: 'Real facilities near {place} (OpenStreetMap)',
      rm: '{place} ke qareeb asli facilities (OpenStreetMap)',
      ur: '{place} کے قریب اصل سہولتیں (OpenStreetMap)'
    },
    facType_bhu: { en: 'BHU', rm: 'BHU', ur: 'BHU' },
    facType_rhc: { en: 'RHC', rm: 'RHC', ur: 'RHC' },
    facType_thq: { en: 'THQ', rm: 'THQ', ur: 'THQ' },
    facType_dhq: { en: 'DHQ', rm: 'DHQ', ur: 'DHQ' },
    facType_hospital: { en: 'Hospital', rm: 'Hospital', ur: 'ہسپتال' },
    facType_clinic: { en: 'Clinic', rm: 'Clinic', ur: 'کلینک' },
    facType_doctor: { en: 'Doctor\'s clinic', rm: 'Doctor clinic', ur: 'ڈاکٹر کلینک' }
  };
  Object.keys(add).forEach(function (k) {
    U[k] = Object.assign({}, U[k] || {}, add[k]);
  });
})();
