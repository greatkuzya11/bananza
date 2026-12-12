export const HEROES = {
  kuzy: { name: 'Кузя', genitive: 'Кузи' },
  dron: { name: 'Дрон', genitive: 'Дрона' },
  max: { name: 'Макс', genitive: 'Макса' },
} as const;

export type Hero = keyof typeof HEROES;
export const HERO_ORDER: Hero[] = ['kuzy', 'dron', 'max'];

export function isHero(value: unknown): value is Hero {
  return value === 'kuzy' || value === 'dron' || value === 'max';
}

export function nextHero(hero: Hero): Hero {
  return HERO_ORDER[(HERO_ORDER.indexOf(hero) + 1) % HERO_ORDER.length];
}
