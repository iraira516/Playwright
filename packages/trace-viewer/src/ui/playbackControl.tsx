/*
  Copyright (c) Microsoft Corporation.

  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
*/

import { Toolbar } from '@web/components/toolbar';
import { ToolbarButton, ToolbarSeparator } from '@web/components/toolbarButton';
import { msToString } from '@web/uiUtils';
import * as React from 'react';
import type { ActionTraceEventInContext } from '@isomorphic/trace/traceModel';
import './playbackControl.css';

const speeds = [0.5, 1, 2];

export const PlaybackControl: React.FC<{
  actions: ActionTraceEventInContext[];
  selectedAction: ActionTraceEventInContext | undefined;
  onActionSelected: (action: ActionTraceEventInContext) => void;
}> = ({ actions, selectedAction, onActionSelected }) => {
  const [playing, setPlaying] = React.useState(false);
  const [speedIndex, setSpeedIndex] = React.useState(1);
  const [dragging, setDragging] = React.useState(false);
  // Raw drag position as a fraction [0,1] — keeps thumb under cursor during drag.
  const [dragFraction, setDragFraction] = React.useState<number | undefined>(undefined);
  // Continuous time cursor for smooth scrubber movement during playback.
  const [cursorTime, setCursorTime] = React.useState<number | undefined>(undefined);
  const speed = speeds[speedIndex];

  const currentIndex = selectedAction ? actions.indexOf(selectedAction) : -1;

  // Boundaries derived from actions: first startTime to last endTime, no padding.
  const { tMin, tMax } = React.useMemo(() => {
    if (!actions.length)
      return { tMin: 0, tMax: 1 };
    const first = actions[0].startTime;
    let last = first;
    for (const a of actions)
      last = Math.max(last, a.endTime || a.startTime);
    return { tMin: first, tMax: last === first ? first + 1 : last };
  }, [actions]);
  const duration = tMax - tMin;

  const actionsRef = React.useRef(actions);
  actionsRef.current = actions;

  const onActionSelectedRef = React.useRef(onActionSelected);
  onActionSelectedRef.current = onActionSelected;

  const scrubberRef = React.useRef<HTMLDivElement>(null);

  // Find the action nearest to time t by startTime.
  const actionIndexAtTime = React.useCallback((t: number): number => {
    let lo = 0, hi = actions.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (actions[mid].startTime <= t)
        lo = mid;
      else
        hi = mid - 1;
    }
    // lo is the last action with startTime <= t. Check if next one is closer.
    if (lo < actions.length - 1) {
      const distPrev = t - actions[lo].startTime;
      const distNext = actions[lo + 1].startTime - t;
      if (distNext < distPrev)
        return lo + 1;
    }
    return lo;
  }, [actions]);

  // Time position of the selected action (its startTime), used when not playing.
  const selectedTime = selectedAction ? selectedAction.startTime : tMin;

  // Determine the displayed percent position.
  let percent: number;
  if (dragging && dragFraction !== undefined) {
    // During drag: follow the mouse exactly.
    percent = dragFraction * 100;
  } else if (playing && cursorTime !== undefined) {
    // During playback: continuous time cursor.
    percent = Math.max(0, Math.min(100, ((cursorTime - tMin) / duration) * 100));
  } else {
    // Idle: snap to selected action's time position.
    percent = Math.max(0, Math.min(100, ((selectedTime - tMin) / duration) * 100));
  }

  // Playback via requestAnimationFrame — advances cursorTime continuously.
  React.useEffect(() => {
    if (!playing)
      return;
    let rafId: number;
    let lastFrameTime: number | undefined;
    let traceTime = selectedTime;
    let lastSelectedIndex = currentIndex;

    setCursorTime(traceTime);

    const tick = (now: number) => {
      if (lastFrameTime !== undefined) {
        const delta = (now - lastFrameTime) * speed;
        traceTime = Math.min(traceTime + delta, tMax);
      }
      lastFrameTime = now;
      setCursorTime(traceTime);

      // Select action when cursor crosses into its time range.
      const idx = actionIndexAtTime(traceTime);
      if (idx !== lastSelectedIndex) {
        lastSelectedIndex = idx;
        onActionSelectedRef.current(actionsRef.current[idx]);
      }

      if (traceTime >= tMax) {
        setPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, speed]);

  // Clear cursorTime when playback stops so we snap back to action-based position.
  React.useEffect(() => {
    if (!playing)
      setCursorTime(undefined);
  }, [playing]);

  const togglePlay = React.useCallback(() => {
    if (!actions.length)
      return;
    if (!playing && currentIndex >= actions.length - 1)
      onActionSelected(actions[0]);
    setPlaying(!playing);
  }, [playing, actions, currentIndex, onActionSelected]);

  const stop = React.useCallback(() => {
    setPlaying(false);
    if (actions.length)
      onActionSelected(actions[0]);
  }, [actions, onActionSelected]);

  const prev = React.useCallback(() => {
    if (currentIndex > 0)
      onActionSelected(actions[currentIndex - 1]);
  }, [actions, currentIndex, onActionSelected]);

  const next = React.useCallback(() => {
    if (currentIndex < actions.length - 1)
      onActionSelected(actions[currentIndex + 1]);
  }, [actions, currentIndex, onActionSelected]);

  const cycleSpeed = React.useCallback(() => {
    setSpeedIndex(i => (i + 1) % speeds.length);
  }, []);

  // Stop playback when actions change.
  React.useEffect(() => {
    setPlaying(false);
  }, [actions]);

  // Scrubber drag — thumb follows mouse, action selection on move, snap on release.
  const fractionFromMouseEvent = React.useCallback((e: MouseEvent | React.MouseEvent) => {
    const rect = scrubberRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }, []);

  const selectActionAtFraction = React.useCallback((fraction: number) => {
    if (!actions.length)
      return;
    const t = tMin + fraction * duration;
    const idx = actionIndexAtTime(t);
    onActionSelectedRef.current(actionsRef.current[idx]);
  }, [actions, tMin, duration, actionIndexAtTime]);

  const onScrubberMouseDown = React.useCallback((e: React.MouseEvent) => {
    if (!actions.length || e.button !== 0)
      return;
    e.preventDefault();
    setDragging(true);
    setPlaying(false);
    const fraction = fractionFromMouseEvent(e);
    setDragFraction(fraction);
    selectActionAtFraction(fraction);

    const onMouseMove = (me: MouseEvent) => {
      const f = fractionFromMouseEvent(me);
      setDragFraction(f);
      selectActionAtFraction(f);
    };
    const onMouseUp = (me: MouseEvent) => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      const f = fractionFromMouseEvent(me);
      selectActionAtFraction(f);
      // Clear drag state — thumb will animate to the snapped action position.
      setDragFraction(undefined);
      setDragging(false);
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [actions, selectActionAtFraction, fractionFromMouseEvent]);

  if (!actions.length)
    return null;

  // Tick marks at each action's startTime.
  const ticks = actions.length <= 200 ? actions.map(a => ((a.startTime - tMin) / duration) * 100) : undefined;

  // When not playing and not dragging, the thumb animates to snap to the action position.
  const animating = !playing && !dragging;
  const displayTime = dragging && dragFraction !== undefined ? tMin + dragFraction * duration : playing && cursorTime !== undefined ? cursorTime : selectedTime;
  const elapsed = msToString(displayTime - tMin);
  const total = msToString(tMax - tMin);

  return <Toolbar noShadow className='playback-control'>
    <ToolbarButton icon='chevron-left' title='Previous action' onClick={prev} disabled={currentIndex <= 0} />
    <ToolbarButton icon={playing ? 'debug-pause' : 'play'} title={playing ? 'Pause' : 'Play'} onClick={togglePlay} />
    <ToolbarButton icon='debug-stop' title='Stop' onClick={stop} disabled={!playing && currentIndex <= 0} />
    <ToolbarButton icon='chevron-right' title='Next action' onClick={next} disabled={currentIndex >= actions.length - 1} />
    <ToolbarSeparator />
    <span className='playback-time'>{elapsed}</span>
    <div
      className='playback-scrubber'
      ref={scrubberRef}
      onMouseDown={onScrubberMouseDown}
      role='slider'
      aria-label='Playback position'
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
    >
      <div className='playback-track' />
      <div
        className={'playback-track-filled' + (animating ? ' animated' : '')}
        style={{ 'width': `${percent}%` }}
      />
      {ticks?.map((p, i) => (
        <div key={i} className='playback-tick' style={{ 'left': `${p}%` }} />
      ))}
      <div
        className={'playback-thumb' + (animating ? ' animated' : '')}
        style={{ 'left': `${percent}%` }}
      />
    </div>
    <span className='playback-time'>{total}</span>
    <button className='playback-speed' onClick={cycleSpeed} title='Playback speed'>
      {speed}x
    </button>
  </Toolbar>;
};
