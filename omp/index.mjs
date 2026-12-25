import { getAgentDir } from '@oh-my-pi/pi-coding-agent';
import { install } from './host.mjs';

export default function nonllis(api) {
  install(api, getAgentDir());
}
