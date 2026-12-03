// V4：角色圖示改用表情符號（emoji），不再使用 SVG 線稿。
// 每個角色一個 emoji，搭配陣營色外框；沒有角色時顯示問號。
import type { RoleId } from '../../shared/types.js';
import { ROLE_BY_ID } from '../../shared/constants.js';

interface Props {
  roleId: RoleId | null;
  size?: number;
  title?: string;
}

const EMOJI: Record<RoleId, string> = {
  werewolf: '🐺',
  hidden_wolf: '🕶️',
  white_wolf_king: '👑',
  wolf_king: '🎖️',
  wolf_beauty: '💋',
  guard: '🛡️',
  witch: '🧪',
  seer: '🔮',
  hunter: '🎯',
  idiot: '🤪',
  knight: '⚔️',
  bear: '🐻',
  elder: '🧙',
  crow: '🐦‍⬛',
  jailer: '🔒',
  ghost: '👻',
  villager: '🌾',
  vote_villager: '🗳️',
  detective_villager: '🔍',
  substitute_villager: '🔁',
  cupid: '💘',
};

const CAMP_COLOR: Record<string, string> = {
  wolf: '#c98b83',
  god: '#a79fbd',
  villager: '#93b294',
  third: '#c2b078',
};

export default function RoleAvatar({ roleId, size = 56, title }: Props) {
  const emoji = roleId === null ? '❔' : EMOJI[roleId];
  const camp = roleId === null ? null : ROLE_BY_ID[roleId]?.camp ?? 'villager';
  const color = camp ? CAMP_COLOR[camp] ?? '#8b9bb0' : '#5a635c';
  const label = title ?? (roleId === null ? '等待發牌' : ROLE_BY_ID[roleId].name);
  return (
    <span
      className="role-avatar"
      role="img"
      aria-label={label}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.52),
        borderColor: color,
        background: 'rgba(21, 27, 36, 0.85)',
      }}
    >
      {emoji}
    </span>
  );
}
