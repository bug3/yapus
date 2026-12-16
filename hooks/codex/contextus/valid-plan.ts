import { isMonthName } from '../../shared/sessions/is-month-name.ts';
import { isTopicName } from '../../shared/sessions/is-topic-name.ts';

export function validPlan(plan: string): boolean {
  const [month = '', topic = '', ...extra] = plan.split('/');

  return extra.length === 0 && isMonthName(month) && isTopicName(topic);
}
