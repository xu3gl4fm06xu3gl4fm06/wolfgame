import { ROLE_BY_ID } from '../../shared/constants.js';
import type { RoleId } from '../../shared/types.js';
import { CAMP_LABELS } from '../labels.js';

interface Props {
  role: RoleId | null;
  compact?: boolean;
}

// 自己的角色卡；沒有角色顯示等待發牌。
export default function RoleCard({ role, compact = false }: Props) {
  if (role === null) {
    return (
      <div className="role-card role-card-empty">
        <span className="role-card-title">等待發牌</span>
        <span className="role-card-desc">開局後才會顯示你的身分。</span>
      </div>
    );
  }
  const def = ROLE_BY_ID[role];
  return (
    <div className={compact ? 'role-card role-card-compact' : 'role-card'}>
      <span className="role-card-title">{def.name}</span>
      <span className="role-card-camp">{CAMP_LABELS[def.camp]}</span>
      {!compact && <span className="role-card-desc">{def.desc}</span>}
    </div>
  );
}
