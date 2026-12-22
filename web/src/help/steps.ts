import { useQuery } from '@tanstack/react-query';
import {
  Building2, CalendarDays, Drumstick, FileBarChart, FlaskConical, KeyRound, Megaphone, Radio, Settings, ShieldCheck, Smartphone, UserRound, Users,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { get } from '../lib/api';
import type { Page } from '../ui/sidebar';
import { Barn, Cow, Fence, Medicine, Needle, Scale, Tag, Trough, Truck } from '../ui/field-icons';
import { useGuide } from './guide';
import { STEP_STOPS, TOURS } from './tours';

export type Step = { key: string; title: string; why: string; to: string; done: boolean; optional: boolean; count?: number };

export const STEP_ICONS: Record<string, Page['icon']> = {
  organization: Building2, farm: Barn, paddocks: Fence, people: Users, phone: Smartphone, animals: Cow, chips: Tag,
  weighing: Scale, 'my-weighing': Scale, calendar: CalendarDays, fleet: Truck, shipment: Truck, trough: Trough, 'my-trough': Trough,
  settings: Settings, 'my-device': Smartphone, products: Medicine, 'my-health': Needle, 'my-exam': FlaskConical, 'my-notice': Megaphone,
  receive: Truck, slaughter: Drumstick, 'cut-lot': Tag, 'see-proofs': ShieldCheck, 'see-reports': FileBarChart, 'my-phone': UserRound,
  'driver-app': Smartphone, 'driver-trip': Truck, 'driver-tracking': Radio, 'two-step': KeyRound, client: Building2, 'client-at-work': Cow, team: Users,
};

/** Passo que se cumpre fazendo o passeio da tela inteira. */
const tourOf = (step: Step) => step.key.startsWith('see-') ? TOURS.find((tour) => tour.path === step.to) : undefined;

export function useSteps() {
  const { canOpen, memory, show, startTour } = useGuide();
  const query = useQuery({
    queryKey: ['onboarding'],
    queryFn: async () => (await get<{ data: { steps: Step[] } }>('/onboarding')).data.steps,
    // Quem volta de cadastrar algo espera ver o passo pronto.
    refetchOnMount: 'always',
  });
  const steps = useMemo(() => query.data
    ?.filter((step) => canOpen(step.to))
    .map((step) => ({ ...step, done: step.done || memory.done.has(tourOf(step)?.id ?? '') })), [query.data, canOpen, memory.done]);
  const main = steps?.filter((step) => !step.optional) ?? [];
  const done = main.filter((step) => step.done).length;

  // O que ficou pronto desde a última visita ganha carimbo na frente da pessoa, uma vez.
  const [fresh, setFresh] = useState<string[]>([]);
  const ready = steps?.filter((step) => step.done).map((step) => step.key).join(' ');
  const { stepsSeen, keep } = memory;
  useEffect(() => {
    if (ready === undefined) return;
    const now = ready.split(' ').filter(Boolean);
    const news = stepsSeen ? now.filter((key) => !stepsSeen.includes(key)) : [];
    if (news.length > 0) setFresh((current) => [...current, ...news]);
    if (!stepsSeen || news.length > 0) keep({ stepsSeen: now });
  }, [ready, stepsSeen, keep]);

  return {
    query, steps, main, done, fresh,
    extra: steps?.filter((step) => step.optional) ?? [],
    next: main.find((step) => !step.done),
    complete: main.length > 0 && done === main.length,
    /** Acabou agora, na frente da pessoa. */
    justFinished: main.length > 0 && done === main.length && main.some((step) => fresh.includes(step.key)),
    open: (step: Step) => {
      const tour = tourOf(step);
      if (tour) startTour(tour);
      else show(step.to, STEP_STOPS[step.key] ?? [{ on: ['.page-head h1'], title: step.title, text: step.why }]);
    },
  };
}
