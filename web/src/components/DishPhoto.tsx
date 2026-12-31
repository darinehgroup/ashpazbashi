import { useState } from 'react';
import type { Course } from '../../../core/recipes.ts';
import { moodOf, plateOf, tintOf } from '../dish.ts';
import { photoOf } from '../foodPhotos.ts';
import { Plate } from './plates.tsx';

type Props = {
  /** Null for a dish of which only the name is known. */
  id: string | null;
  name: string;
  course?: Course | undefined;
  size?: 'full' | 'thumb' | 'small';
};

/** The square of a dish: its photo when there is one, else its drawn plate. The name always stands beside it. */
export function DishPhoto({ id, name, course, size = 'full' }: Props) {
  const photo = id === null ? undefined : photoOf(id);
  // Without a connection a photo may not come.
  const [failed, setFailed] = useState('');
  return (
    <span className={`dish-photo dish-photo-${size}`} data-mood={moodOf(name, course)}>
      {photo && failed !== photo ? (
        <img src={photo} alt="" loading="lazy" decoding="async" onError={() => setFailed(photo)} />
      ) : (
        <Plate kind={plateOf(name, course)} tint={tintOf(name)} />
      )}
    </span>
  );
}
