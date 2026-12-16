import { readProjectModels } from '../../delegate/models.mjs';
import { run } from './installer.mjs';
import { loadBundle } from './source.mjs';

run({ ...loadBundle(), readProjectModels });
