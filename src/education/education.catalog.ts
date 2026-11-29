export type CatalogGrade = { id: string; name: string; order: number; needsField: boolean };
export type CatalogStage = { id: string; name: string; order: number; grades: CatalogGrade[] };
export type CatalogField = { id: string; name: string; order: number };
export type CatalogGroup = { id: string; name: string; order: number; fields: CatalogField[] };
export type CatalogBranch = {
  id: string;
  name: string;
  order: number;
  note?: string;
  groups: CatalogGroup[];
  fields: CatalogField[];
};

function grades(stage: string, names: string[], needsField: boolean): CatalogGrade[] {
  return names.map((name, index) => ({
    id: `${stage}-${index + 1}`,
    name,
    order: index + 1,
    needsField,
  }));
}

function fields(prefix: string, names: string[]): CatalogField[] {
  return names.map((name, index) => ({
    id: `${prefix}-${index + 1}`,
    name,
    order: index + 1,
  }));
}

// برنامه درسی ملی: پیش‌دبستان اختیاری، سپس ۱۲ پایه در نظام ۶-۳-۳.
// شاخه نظری چهار رشته دارد. رشته‌های فنی‌وحرفه‌ای از کتاب معرفی رشته‌ها، چاپ ۱۴۰۰ سازمان پژوهش.
// کاردانش صدها استاندارد مهارتی متغیر دارد؛ اینجا چهار زمینه رسمی آن ذخیره می‌شود.
export const EDUCATION_CATALOG: { stages: CatalogStage[]; branches: CatalogBranch[] } = {
  stages: [
    {
      id: 'preschool',
      name: 'پیش‌دبستان',
      order: 1,
      grades: [
        { id: 'pre-1', name: 'پیش‌دبستانی دوره اول (۵ سال)', order: 1, needsField: false },
        { id: 'pre-2', name: 'پیش‌دبستانی دوره دوم (۶ سال)', order: 2, needsField: false },
      ],
    },
    {
      id: 'elementary',
      name: 'ابتدایی',
      order: 2,
      grades: grades('elementary', ['اول', 'دوم', 'سوم', 'چهارم', 'پنجم', 'ششم'], false),
    },
    {
      id: 'lower-secondary',
      name: 'متوسطه اول',
      order: 3,
      grades: grades('lower', ['هفتم', 'هشتم', 'نهم'], false),
    },
    {
      id: 'upper-secondary',
      name: 'متوسطه دوم',
      order: 4,
      grades: grades('upper', ['دهم', 'یازدهم', 'دوازدهم'], true),
    },
  ],
  branches: [
    {
      id: 'theoretical',
      name: 'نظری',
      order: 1,
      fields: fields('theoretical', ['ریاضی و فیزیک', 'علوم تجربی', 'ادبیات و علوم انسانی', 'علوم و معارف اسلامی']),
      groups: [],
    },
    {
      id: 'technical',
      name: 'فنی و حرفه‌ای',
      order: 2,
      fields: [],
      groups: [
        {
          id: 'technical-services',
          name: 'خدمات',
          order: 1,
          fields: fields('technical-services', ['تربیت بدنی', 'تربیت کودک', 'حسابداری', 'حمل و نقل', 'ناوبری']),
        },
        {
          id: 'technical-industry',
          name: 'صنعت',
          order: 2,
          fields: fields('technical-industry', [
            'الکترونیک',
            'الکترونیک و مخابرات دریایی',
            'الکتروتکنیک',
            'تأسیسات مکانیکی',
            'چاپ',
            'ساختمان',
            'سرامیک',
            'شبکه و نرم‌افزار رایانه',
            'صنایع چوب و مبلمان',
            'صنایع شیمیایی',
            'صنایع فلزی',
            'صنایع نساجی',
            'ماشین‌ابزار',
            'متالورژی',
            'مکانیک خودرو',
            'مکانیک موتورهای دریایی',
            'معدن',
            'مکاترونیک',
          ]),
        },
        {
          id: 'technical-agriculture',
          name: 'کشاورزی',
          order: 3,
          fields: fields('technical-agriculture', ['امور باغی', 'امور دامی', 'امور زراعی', 'صنایع غذایی', 'ماشین‌های کشاورزی']),
        },
        {
          id: 'technical-art',
          name: 'هنر',
          order: 4,
          fields: fields('technical-art', [
            'پویانمایی',
            'تولید برنامه تلویزیونی',
            'سینما',
            'صنایع دستی، بافت فرش',
            'طراحی و دوخت',
            'فتوگرافیک',
            'گرافیک',
            'معماری داخلی',
            'موسیقی، نوازندگی ساز ایرانی',
            'موسیقی، نوازندگی ساز جهانی',
            'نقشه‌کشی معماری',
            'نقاشی',
            'نمایش',
          ]),
        },
      ],
    },
    {
      id: 'vocational',
      name: 'کاردانش',
      order: 3,
      note: 'رشته‌های مهارتی کاردانش متعدد و متغیرند. مدرسه زمینه تحصیلی را انتخاب می‌کند.',
      fields: [],
      groups: [
        {
          id: 'vocational-grounds',
          name: 'زمینه تحصیلی',
          order: 1,
          fields: fields('vocational', ['صنعت', 'خدمات', 'کشاورزی', 'هنر']),
        },
      ],
    },
  ],
};
