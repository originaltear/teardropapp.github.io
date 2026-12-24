/**
 * The drawings of "Month in Tears", shared by the screen and the posters.
 * Everything holds still: this one is a page to read, not a show.
 */
import { View, Text } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { EmotionIcon, ICON_RATIO } from './EmotionIcon';
import { countLabel, Drop, DropNumber } from './WrappedParts';
import { TEXT_TERTIARY } from '../lib/colors';
import { feelingColor, NO_FEELING, type MonthData } from '../lib/month';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** One cry's feeling as its own icon; a plain grey drop when none was chosen. */
export function FeelingDrop({ emotion, size }: { emotion: string | null; size: number }) {
  return emotion ? <EmotionIcon emotion={emotion} size={size} /> : <Drop size={size} color={NO_FEELING} />;
}

/** The month as a calendar: a dot for each day, a drop for each day with tears. */
export function MonthGrid({ month, width, rowHeight, drop, label, dot }: {
  month: Pick<MonthData, 'weeks' | 'name'>;
  width: number;
  rowHeight: number;
  /** Height of a drop. */
  drop: number;
  /** Size of the weekday letters. */
  label: number;
  /** Size of an empty day. */
  dot: number;
}) {
  const cell = width / 7;
  const days = month.weeks.flat().filter(d => d && d.count > 0).map(d => d!.day);
  return (
    <View
      style={{ width }} accessible
      accessibilityLabel={`Calendar. Tears on ${month.name} ${days.join(', ')}`}
    >
      <View style={{ flexDirection: 'row' }}>
        {WEEKDAYS.map((d, i) => (
          <Text
            key={i} allowFontScaling={false}
            style={{ width: cell, textAlign: 'center', fontSize: label, lineHeight: label * 1.7, color: TEXT_TERTIARY }}
          >{d}</Text>
        ))}
      </View>
      {month.weeks.map((week, w) => (
        <View key={w} style={{ flexDirection: 'row', height: rowHeight }}>
          {week.map((day, i) => (
            <View key={i} style={{ width: cell, alignItems: 'center', justifyContent: 'center' }}>
              {day && (day.count === 0 ? (
                <Svg width={dot} height={dot}><Circle cx={dot / 2} cy={dot / 2} r={dot / 2} fill="#334155" /></Svg>
              ) : day.count === 1 ? (
                <FeelingDrop emotion={day.emotion} size={drop} />
              ) : (
                <View style={{ width: drop * ICON_RATIO, height: drop }}>
                  <Drop size={drop} color={feelingColor(day.emotion)} />
                  <DropNumber label={countLabel(day.count)!} size={drop} />
                </View>
              ))}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
