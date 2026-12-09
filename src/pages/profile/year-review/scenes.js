/**
 * The scenes of the year in review, in the order of the story. A scene whose data is missing
 * returns null from build() and is left out. The contract is at the top of kit.js.
 */

import open from './scenes/open.js';
import time from './scenes/time.js';
import rhythm from './scenes/rhythm.js';
import genre from './scenes/genre.js';
import people from './scenes/people.js';
import guess from './scenes/guess.js';
import room from './scenes/room.js';
import temper from './scenes/temper.js';
import film from './scenes/film.js';
import geo from './scenes/geo.js';
import friend from './scenes/friend.js';
import marathon from './scenes/marathon.js';
import type from './scenes/type.js';
import credits from './scenes/credits.js';
import final from './scenes/final.js';

export const SCENES = [open, time, rhythm, genre, people, guess, room, temper, film, geo, friend, marathon, type, credits, final];
