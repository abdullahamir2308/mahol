import type { Story } from "@ladle/react";
import { Gauge, MapPin, Users, Wallet } from "lucide-react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn, longUr, STARTS_AT } from "../stories/fixtures";
import { DateTile, FactRow, StatTiles } from "./facts";

export default { title: "Components/Facts" };

const stats = [
  { key: "spots", label: "Spots left", value: "3", icon: <Users className="size-4" /> },
  { key: "cost", label: "Per person", value: "PKR 500", icon: <Wallet className="size-4" /> },
  { key: "level", label: "Level", value: "Beginner", icon: <Gauge className="size-4" /> },
];

export const Default: Story = () => (
  <Frame>
    <Group title="Date tiles">
      <div className="flex items-center gap-3">
        <DateTile date={STARTS_AT} size="sm" />
        <DateTile date={STARTS_AT} size="md" />
        <DateTile date={STARTS_AT} size="lg" />
      </div>
    </Group>
    <ul className="flex flex-col gap-4">
      <li>
        <FactRow
          leading={<DateTile date={STARTS_AT} size="lg" />}
          primary="Sunday, 20 December"
          secondary="6:00 PM to 9:00 PM"
          label="Date and time"
        />
      </li>
      <li>
        <FactRow
          icon={<MapPin className="size-5" />}
          primary="F-9 Park · Islamabad"
          secondary="Exact spot shared once you're in"
          label="Area"
        />
      </li>
    </ul>
    <StatTiles items={stats} />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <StatTiles items={[]} loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="Two tiles (no level)">
      <StatTiles items={stats.slice(0, 2)} />
    </Group>
    <FactRow icon={<MapPin className="size-5" />} primary="Islamabad" />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Invalid date: the tile is omitted">
      <FactRow
        leading={<DateTile date="not-a-date" />}
        icon={<MapPin className="size-5" />}
        primary="Date to be confirmed"
      />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <FactRow
      leading={<DateTile date={STARTS_AT} size="lg" />}
      primary="اتوار، 20 دسمبر"
      secondary="6:00 PM سے 9:00 PM"
    />
    <StatTiles
      items={[
        { key: "spots", label: "باقی جگہیں", value: "3" },
        { key: "cost", label: "فی کس", value: "PKR 500" },
        { key: "level", label: "سطح", value: "ابتدائی" },
      ]}
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <FactRow icon={<MapPin className="size-5" />} primary={longEn} secondary={longEn} />
    <StatTiles
      items={[
        { key: "spots", label: "Spots left", value: "48" },
        { key: "cost", label: "Per person", value: "PKR 1,234,567" },
        { key: "level", label: "Level", value: "Intermediate" },
      ]}
    />
    <Urdu>
      <FactRow icon={<MapPin className="size-5" />} primary={longUr} />
    </Urdu>
  </Frame>
);
