import { describe, it, expect } from 'vitest';
import { extractFeedItems, extractRichGrid } from './feedExtractor';

function makeInitialData(items: unknown[], reflowOptions?: unknown) {
  return {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                richGridRenderer: {
                  contents: items,
                  reflowOptions,
                },
              },
            },
          },
        ],
      },
    },
  };
}

function makeContinuationResponse(items: unknown[], type: 'reload' | 'append' = 'reload') {
  const action =
    type === 'reload'
      ? { reloadContinuationItemsCommand: { targetId: 'grid', continuationItems: items } }
      : { appendContinuationItemsAction: { continuationItems: items } };

  return { onResponseReceivedActions: [action] };
}

const sampleItems = [
  { richItemRenderer: { content: { lockupViewModel: { contentId: 'vid1' } } } },
  { richItemRenderer: { content: { lockupViewModel: { contentId: 'vid2' } } } },
];

describe('extractFeedItems', () => {
  it('extracts from ytInitialData structure', () => {
    const data = makeInitialData(sampleItems);
    const result = extractFeedItems(data);

    expect(result).toBe(data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer.contents);
    expect(result).toHaveLength(2);
  });

  it('extracts from reload continuation response', () => {
    const data = makeContinuationResponse(sampleItems, 'reload');
    const result = extractFeedItems(data);

    expect(result).toHaveLength(2);
    expect(result).toBe(
      (data.onResponseReceivedActions[0] as Record<string, any>)
        .reloadContinuationItemsCommand.continuationItems,
    );
  });

  it('extracts from append continuation response', () => {
    const data = makeContinuationResponse(sampleItems, 'append');
    const result = extractFeedItems(data);

    expect(result).toHaveLength(2);
  });

  it('returns null for empty/null input', () => {
    expect(extractFeedItems(null)).toBeNull();
    expect(extractFeedItems(undefined)).toBeNull();
    expect(extractFeedItems({})).toBeNull();
  });

  it('returns null for unrecognized structure', () => {
    expect(extractFeedItems({ something: 'else' })).toBeNull();
    expect(extractFeedItems({ contents: {} })).toBeNull();
  });

  it('returns a mutable reference (mutations affect original)', () => {
    const data = makeInitialData([...sampleItems]);
    const items = extractFeedItems(data)!;
    items.unshift({ injected: true });

    const grid = (data as any).contents.twoColumnBrowseResultsRenderer
      .tabs[0].tabRenderer.content.richGridRenderer;
    expect(grid.contents[0]).toEqual({ injected: true });
  });
});

describe('rich-grid reflow options', () => {
  it('keeps validated options and the original mutable grid reference', () => {
    const options = { minimumRowsOfVideosAtStart: 1, minimumRowsOfVideosBetweenSections: 1 };
    const data = makeInitialData(sampleItems, options);
    const grid = extractRichGrid(data);

    expect(grid).toBe(data.contents.twoColumnBrowseResultsRenderer.tabs[0].tabRenderer.content.richGridRenderer);
    expect(grid?.reflowOptions).toBe(options);
  });

  it.each([null, [], 'invalid', { minimumRowsOfVideosAtStart: '1' }].map((options) => ({ options })))(
    'rejects malformed reflow configuration at the external payload boundary: $options',
    ({ options }) => {
      expect(extractRichGrid(makeInitialData(sampleItems, options))).toBeNull();
    },
  );
});
