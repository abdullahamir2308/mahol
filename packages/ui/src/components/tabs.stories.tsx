import type { Story } from "@ladle/react";
import { Frame } from "../stories/frames";
import { longEn, longUr, planEn } from "../stories/fixtures";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { PlanCard, PlanCardSkeleton } from "./plan-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

export default { title: "Components/Tabs" };

export const Default: Story = () => (
  <Frame>
    <Tabs defaultValue="hosting">
      <TabsList label="My plans">
        <TabsTrigger value="hosting" count={2}>
          Hosting
        </TabsTrigger>
        <TabsTrigger value="going">Going</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
      </TabsList>
      <TabsContent value="hosting">
        <PlanCard {...planEn} />
      </TabsContent>
      <TabsContent value="going">Plans you joined.</TabsContent>
      <TabsContent value="past">Plans that finished.</TabsContent>
    </Tabs>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Tabs defaultValue="going">
      <TabsList label="My plans">
        <TabsTrigger value="hosting">Hosting</TabsTrigger>
        <TabsTrigger value="going">Going</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
      </TabsList>
      <TabsContent value="going">
        <PlanCardSkeleton />
      </TabsContent>
    </Tabs>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Tabs defaultValue="past">
      <TabsList label="My plans">
        <TabsTrigger value="hosting">Hosting</TabsTrigger>
        <TabsTrigger value="going">Going</TabsTrigger>
        <TabsTrigger value="past">Past</TabsTrigger>
      </TabsList>
      <TabsContent value="past">
        <EmptyState
          title="No past plans"
          description="Plans you attend will be kept here."
          headingLevel={3}
        />
      </TabsContent>
    </Tabs>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Tabs defaultValue="going">
      <TabsList label="My plans">
        <TabsTrigger value="hosting">Hosting</TabsTrigger>
        <TabsTrigger value="going">Going</TabsTrigger>
      </TabsList>
      <TabsContent value="going">
        <ErrorState onRetry={() => undefined} />
      </TabsContent>
    </Tabs>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Tabs defaultValue="hosting">
      <TabsList label="میرے پلان">
        <TabsTrigger value="hosting" count={2}>
          میزبانی
        </TabsTrigger>
        <TabsTrigger value="going">شرکت</TabsTrigger>
        <TabsTrigger value="past">گزشتہ</TabsTrigger>
      </TabsList>
      <TabsContent value="hosting">یہاں آپ کے بنائے ہوئے پلان نظر آئیں گے۔</TabsContent>
      <TabsContent value="going">جن پلان میں آپ شامل ہیں۔</TabsContent>
      <TabsContent value="past">ختم ہو چکے پلان۔</TabsContent>
    </Tabs>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Tabs defaultValue="a">
      <TabsList label={longEn}>
        <TabsTrigger value="a">{longEn}</TabsTrigger>
        <TabsTrigger value="b" count={120}>
          Pending requests from new members
        </TabsTrigger>
        <TabsTrigger value="c">{longUr}</TabsTrigger>
        <TabsTrigger value="d">Past</TabsTrigger>
      </TabsList>
      <TabsContent value="a">{longEn}</TabsContent>
    </Tabs>
  </Frame>
);
