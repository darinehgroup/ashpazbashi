import type { Recipe } from '../../core/recipes.ts';
import { asian } from './asian.ts';
import { european } from './european.ts';
import { iranian } from './iranian.ts';
import { world } from './world.ts';

/** The recipes that come with the program. Their ids stay the same for good: links and plans use them. */
export const cookbook: readonly Recipe[] = [...iranian, ...asian, ...european, ...world];
