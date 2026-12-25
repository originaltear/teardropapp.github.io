import { askMap, plan, whenAsked } from '../lib/shortcuts';

it('waits for the map when the app has only just started, and asks once', () => {
  const run = jest.fn();
  askMap('quick'); askMap('drop');
  const stop = whenAsked(run);
  expect(run.mock.calls).toEqual([['drop']]);
  askMap('log');
  expect(run).toHaveBeenLastCalledWith('log');
  stop();
  whenAsked(run)();
  expect(run).toHaveBeenCalledTimes(2);
});

it('never takes anyone away from a cry they are writing', () => {
  expect(plan('log', '/log-cry')).toBeNull();
  expect(plan('quick', '/log-cry')).toBeNull();
  expect(plan('drop', '/log-cry')).toEqual({ ask: 'drop', goToMap: false });
  expect(plan('quick', '/profile')).toEqual({ ask: 'quick', goToMap: true });
});

it('ignores what it does not know', () => {
  expect(plan(null, '/')).toBeNull();
  expect(plan('delete', '/')).toBeNull();
});
