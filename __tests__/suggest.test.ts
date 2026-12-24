import { suggestionReason } from '../lib/social';

test('the reason is said in words', () => {
  const say = (reason: string, via: string | null = null, via_count = 0) => suggestionReason({ reason, via, via_count });
  expect(say('follows_you')).toBe('Follows you');
  expect(say('reacted')).toBe('Reacted to your cries');
  expect(say('mutual', 'Sam', 1)).toBe('Followed by Sam');
  expect(say('mutual', 'Sam', 2)).toBe('Followed by Sam and 1 other');
  expect(say('mutual', 'Sam', 4)).toBe('Followed by Sam and 3 others');
  expect(say('mutual', null, 1)).toBe('Followed by a friend');
});
