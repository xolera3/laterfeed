import '@testing-library/jest-dom/vitest';
import { render } from '@testing-library/svelte';
import { describe, it, expect } from 'vitest';
import DisplayModeDiagram from './DisplayModeDiagram.svelte';
import type { DisplayMode } from '../../../shared/types';

describe('DisplayModeDiagram', () => {
  it('renders SVG with updated viewBox 0 0 136 76', () => {
    const { container } = render(DisplayModeDiagram, { mode: 'first-row' });
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('viewBox', '0 0 136 76');
  });

  it('renders all video cards with uniform height 20 in both row 1 and row 2', () => {
    const { container } = render(DisplayModeDiagram, { mode: 'first-row' });
    // Video card thumbnails have width 37 and height 20
    const cardRects = Array.from(container.querySelectorAll('rect[width="37"]'));
    expect(cardRects).toHaveLength(6);

    cardRects.forEach((rect) => {
      expect(rect).toHaveAttribute('height', '20');
    });

    const row1Rects = cardRects.filter((rect) => rect.getAttribute('y') === '15');
    const row2Rects = cardRects.filter((rect) => rect.getAttribute('y') === '46');
    expect(row1Rects).toHaveLength(3);
    expect(row2Rects).toHaveLength(3);
  });

  const MODES: Array<{ mode: DisplayMode; expectedRow1Playlist: number; expectedRow2Playlist: number }> = [
    { mode: 'first-row', expectedRow1Playlist: 3, expectedRow2Playlist: 0 },
    { mode: 'mixed', expectedRow1Playlist: 1, expectedRow2Playlist: 1 },
    { mode: 'first-row-and-mixed', expectedRow1Playlist: 3, expectedRow2Playlist: 1 },
    { mode: 'full-feed', expectedRow1Playlist: 3, expectedRow2Playlist: 3 },
  ];

  MODES.forEach(({ mode, expectedRow1Playlist, expectedRow2Playlist }) => {
    it(`renders correct playlist indicator circles for mode "${mode}"`, () => {
      const { container } = render(DisplayModeDiagram, { mode });
      const circles = Array.from(container.querySelectorAll('circle'));
      const totalExpected = expectedRow1Playlist + expectedRow2Playlist;
      expect(circles).toHaveLength(totalExpected);

      const row1Circles = circles.filter((c) => c.getAttribute('cy') === '25'); // 15 + 10
      const row2Circles = circles.filter((c) => c.getAttribute('cy') === '56'); // 46 + 10
      expect(row1Circles).toHaveLength(expectedRow1Playlist);
      expect(row2Circles).toHaveLength(expectedRow2Playlist);

      circles.forEach((circle) => {
        expect(circle).toHaveAttribute('r', '3');
      });
    });
  });
});
