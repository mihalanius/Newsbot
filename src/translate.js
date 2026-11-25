'use strict';

// Русские названия популярных событий Forex Factory.
// Ключ — точное английское название из фида/HTML (после normalizeTitle).
// Если события нет в словаре — показываем английское название как есть.

const TITLES = {
  // Инфляция
  'CPI m/m': 'Индекс потребительских цен м/м',
  'CPI y/y': 'Индекс потребительских цен г/г',
  'CPI q/q': 'Индекс потребительских цен кв/кв',
  'Core CPI m/m': 'Базовый индекс потребительских цен м/м',
  'Core CPI y/y': 'Базовый индекс потребительских цен г/г',
  'Trimmed Mean CPI m/m': 'Усечённое среднее CPI м/м',
  'PCE Price Index m/m': 'Индекс цен на личное потребление (PCE) м/м',
  'Core PCE Price Index m/m': 'Базовый индекс цен на личное потребление (PCE) м/м',
  'PPI m/m': 'Индекс цен производителей м/м',
  'Core PPI m/m': 'Базовый индекс цен производителей м/м',
  'Import Prices m/m': 'Цены импорта м/м',
  'Export Prices m/m': 'Цены экспорта м/м',

  // ВВП и занятость
  'GDP q/q': 'ВВП кв/кв',
  'Prelim GDP q/q': 'Предварительный ВВП кв/кв',
  'Final GDP q/q': 'Финальный ВВП кв/кв',
  'Prelim GDP Price Index q/q': 'Предварительный индекс цен ВВП кв/кв',
  'Non-Farm Employment Change': 'Изменение числа занятых в несельскохозяйственном секторе (NFP)',
  'ADP Non-Farm Employment Change': 'Изменение занятости ADP',
  'Unemployment Rate': 'Уровень безработицы',
  'Unemployment Claims': 'Число заявок на пособие по безработице',
  'Average Hourly Earnings m/m': 'Средняя почасовая оплата м/м',
  'Wage Price Index q/q': 'Индекс цен на заработную плату кв/кв',
  'Wage Price Index y/y': 'Индекс цен на заработную плату г/г',
  'Participation Rate': 'Доля рабочей силы в населении',
  'JOLTS Job Openings': 'Открытые вакансии JOLTS',
  'Challenger Job Cuts y/y': 'Сокращения рабочих мест (Challenger) г/г',

  // ФРС
  'FOMC Statement': 'Заявление FOMC',
  'FOMC Meeting Minutes': 'Протоколы заседания FOMC',
  'Federal Funds Rate': 'Ставка по федеральным фондам',
  'FOMC Economic Projections': 'Экономические прогнозы FOMC',
  'FOMC Press Conference': 'Пресс-конференция FOMC',

  // PMI и деловая активность
  'ISM Manufacturing PMI': 'Индекс деловой активности в производстве ISM',
  'ISM Services PMI': 'Индекс деловой активности в сфере услуг ISM',
  'Manufacturing PMI': 'Индекс деловой активности в производстве',
  'Services PMI': 'Индекс деловой активности в сфере услуг',
  'Flash Manufacturing PMI': 'Предварительный индекс деловой активности в производстве',
  'Flash Services PMI': 'Предварительный индекс деловой активности в сфере услуг',
  'CB Consumer Confidence': 'Индекс потребительской уверенности CB',
  'Prelim UoM Consumer Sentiment': 'Предварительный индекс потребительских настроений Мичиганского университета',
  'Prelim UoM Inflation Expectations': 'Предварительные инфляционные ожидания Мичиганского университета',
  'CB Leading Index m/m': 'Опережающий индекс CB м/м',
  'Empire State Manufacturing Index': 'Производственный индекс Empire State',
  'Philly Fed Manufacturing Index': 'Производственный индекс Филадельфийского ФРБ',
  'Richmond Manufacturing Index': 'Производственный индекс Ричмондского ФРБ',
  'Beige Book': 'Бежевая книга',

  // Жильё, промышленность, торговля
  'Existing Home Sales': 'Продажи на вторичном рынке жилья',
  'New Home Sales': 'Продажи новых домов',
  'Pending Home Sales m/m': 'Незавершённые продажи жилья м/м',
  'Building Permits': 'Разрешения на строительство',
  'Housing Starts': 'Начало строительства домов',
  'HPI m/m': 'Индекс цен на жильё м/м',
  'Industrial Production m/m': 'Промышленное производство м/м',
  'Durable Goods Orders m/m': 'Заказы на товары длительного пользования м/м',
  'Core Durable Goods Orders m/m': 'Базовые заказы на товары длительного пользования м/м',
  'Factory Orders m/m': 'Заказы в промышленности м/м',
  'Trade Balance': 'Торговый баланс',
  'Goods Trade Balance': 'Торговый баланс товаров',
  'Current Account': 'Счёт текущих операций',
  'Retail Sales m/m': 'Розничные продажи м/м',
  'Core Retail Sales m/m': 'Базовые розничные продажи м/м',
  'Crude Oil Inventories': 'Запасы сырой нефти',
  'Natural Gas Storage': 'Запасы природного газа',

  // Центробанки
  'RBA Rate Statement': 'Заявление РБА',
  'Cash Rate': 'Ставка РБА',
  'RBA Gov Bullock Speaks': 'Выступление главы РБА Буллок',
  'RBA Gov Lowe Speaks': 'Выступление главы РБА Лоу',
  'RBA Bulletin': 'Бюллетень РБА',
  'ECB Rate Statement': 'Заявление ЕЦБ',
  'ECB Financial Stability Review': 'Обзор финансовой стабильности Европейского центрального банка',
  'ECB President Lagarde Speaks': 'Выступление президента ЕЦБ Лагард',
  'Main Refinancing Rate': 'Основная ставка рефинансирования ЕЦБ',
  'ECB Press Conference': 'Пресс-конференция ЕЦБ',
  'ECB Monetary Policy Meeting Accounts': 'Протокол заседания ЕЦБ',
  'BOE Rate Statement': 'Заявление Банка Англии',
  'BOE Financial Stability Report': 'Обзор финансовой стабильности Банка Англии',
  'FPC Statement': 'Заявление FPC',
  'FPC Meeting Minutes': 'Протоколы заседания FPC',
  'Official Bank Rate': 'Официальная ставка Банка Англии',
  'BOE Gov Bailey Speaks': 'Выступление главы Банка Англии Бейли',
  'BOE Monetary Policy Report': 'Отчёт Банка Англии по монетарной политике',
  'Monetary Policy Report Hearings': 'Слушания по отчёту о монетарной политике',
  'BOJ Policy Rate': 'Ставка Банка Японии',
  'BOJ Press Conference': 'Пресс-конференция Банка Японии',
  'Tokyo Core CPI y/y': 'Базовый CPI Токио г/г',
  'SNB Policy Rate': 'Ставка ШНБ',
  'SNB Chairman Speaks': 'Выступление председателя ШНБ',
  'BOC Rate Statement': 'Заявление Банка Канады',
  'Overnight Rate': 'Ставка овернайт Банка Канады',
  'BOC Gov Macklem Speaks': 'Выступление главы Банка Канады Маклема',
  'RBNZ Rate Statement': 'Заявление РБНЗ',
  'Official Cash Rate': 'Официальная ставка РБНЗ',

  // Германия, Франция, Испания
  'German ifo Business Climate': 'Индекс делового климата ifo (Германия)',
  'German ZEW Economic Sentiment': 'Индекс экономических ожиданий ZEW (Германия)',
  'German Flash Manufacturing PMI': 'Немецкий индекс деловой активности в производственном секторе (сводный)',
  'German Flash Services PMI': 'Немецкий индекс деловой активности в сфере услуг (сводный)',
  'German Flash Composite PMI': 'Немецкий сводный индекс деловой активности (сводный)',
  'French Flash Composite PMI': 'Французский сводный индекс деловой активности (сводный)',
  'German Prelim CPI m/m': 'Предварительный CPI Германии м/м',
  'German Final GDP q/q': 'Финальный ВВП Германии кв/кв',
  'German Unemployment Change': 'Изменение безработицы Германии',
  'German Factory Orders m/m': 'Заказы в промышленности Германии м/м',
  'German Industrial Production m/m': 'Промышленное производство Германии м/м',
  'German Trade Balance': 'Торговый баланс Германии',
  'French Flash Manufacturing PMI': 'Предварительный производственный PMI Франции',
  'French Flash Services PMI': 'Предварительный PMI услуг Франции',
  'French Prelim CPI m/m': 'Предварительный CPI Франции м/м',
  'French Prelim GDP q/q': 'Предварительный ВВП Франции кв/кв',
  'French Consumer Spending m/m': 'Потребительские расходы Франции м/м',
  'Spanish Flash CPI y/y': 'Предварительный CPI Испании г/г',

  // Великобритания, Китай, Канада, Новая Зеландия, Швейцария
  'UK CPI y/y': 'CPI Великобритании г/г',
  'UK Retail Sales m/m': 'Розничные продажи Великобритании м/м',
  'UK GDP m/m': 'ВВП Великобритании м/м',
  'UK Unemployment Rate': 'Уровень безработицы Великобритании',
  'China CPI y/y': 'CPI Китая г/г',
  'China Trade Balance': 'Торговый баланс Китая',
  'China Manufacturing PMI': 'Производственный PMI Китая',
  'China Caixin Manufacturing PMI': 'Производственный PMI Caixin (Китай)',
  'China GDP q/q': 'ВВП Китая кв/кв',
  'China Retail Sales y/y': 'Розничные продажи Китая г/г',
  'China Industrial Production y/y': 'Промышленное производство Китая г/г',
  'Canada Employment Change': 'Изменение занятости Канады',
  'Canada Unemployment Rate': 'Уровень безработицы Канады',
  'Canada CPI m/m': 'CPI Канады м/м',
  'Canada GDP m/m': 'ВВП Канады м/м',
  'NZ CPI q/q': 'CPI Новой Зеландии кв/кв',
  'NZ Employment Change q/q': 'Изменение занятости Новой Зеландии кв/кв',
  'Swiss CPI m/m': 'CPI Швейцарии м/м',
  'Swiss GDP q/q': 'ВВП Швейцарии кв/кв',

  // Прочее
  'Bank Holiday': 'Праздничный день',
  'API Weekly Statistical Bulletin': 'Еженедельный бюллетень API',
  'EIA Short-Term Energy Outlook': 'Краткосрочный энергетический прогноз EIA'
};

const COUNTRIES = {
  USD: { name: 'США', flag: '🇺🇸' },
  EUR: { name: 'ЕС', flag: '🇪🇺' },
  GBP: { name: 'Великобритания', flag: '🇬🇧' },
  JPY: { name: 'Япония', flag: '🇯🇵' },
  AUD: { name: 'Австралия', flag: '🇦🇺' },
  CAD: { name: 'Канада', flag: '🇨🇦' },
  CHF: { name: 'Швейцария', flag: '🇨🇭' },
  CNY: { name: 'Китай', flag: '🇨🇳' },
  NZD: { name: 'Новая Зеландия', flag: '🇳🇿' }
};

const IMPACT_ICONS = {
  high: '🔴',
  medium: '🟡',
  low: '⚪',
  holiday: '🟢'
};

function translateTitle(title) {
  const key = String(title == null ? '' : title).trim();
  return Object.prototype.hasOwnProperty.call(TITLES, key) ? TITLES[key] : key;
}

function countryInfo(currency) {
  const code = String(currency || '').toUpperCase();
  if (Object.prototype.hasOwnProperty.call(COUNTRIES, code)) return COUNTRIES[code];
  return { name: code || '—', flag: '🏳️' };
}

function impactIcon(impact) {
  const key = String(impact || '').toLowerCase();
  return IMPACT_ICONS[key] || '⚪';
}

module.exports = {
  TITLES: TITLES,
  COUNTRIES: COUNTRIES,
  translateTitle: translateTitle,
  countryInfo: countryInfo,
  impactIcon: impactIcon
};
