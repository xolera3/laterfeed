import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  FULL_FEED_SYNTHETIC_CONTINUATION,
  createSyntheticFullFeedContinuation,
  extractThemedPalette,
  extractMenuLabels,
  injectFirstRow,
  injectHorizontalFirstRow,
  injectMixed,
  injectFirstRowAndMixed,
  injectFullFeed,
} from './feedInjector';
import type { CachedVideo, YtFeedItem } from '../../shared/types';

function makeVideoItem(id: string) {
  return {
    richItemRenderer: {
      content: {
        lockupViewModel: {
          contentId: id,
          contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
          metadata: {
            lockupMetadataViewModel: {
              title: { content: `Video ${id}` },
            },
          },
          themedPalette: {
            lightThemePalette: { baseBackground: 4294770672 },
            darkThemePalette: { baseBackground: 4279770114 },
          },
        },
      },
    },
  };
}

const wlVideos: CachedVideo[] = [
  {
    id: 'wl1', title: 'WL Video 1', thumbnailUrl: 'https://wl1.jpg',
    thumbnailWidth: 360, thumbnailHeight: 202,
    durationText: '10:00', authorName: 'WL Channel', authorUrl: '/c/wl',
    authorId: 'UC_WL1',
    viewCountText: '1K', publishedTimeText: '2h ago',
  },
  {
    id: 'wl2', title: 'WL Video 2', thumbnailUrl: 'https://wl2.jpg',
    thumbnailWidth: 360, thumbnailHeight: 202,
    durationText: '20:00', authorName: 'WL Channel 2', authorUrl: '/c/wl2',
    authorId: 'UC_WL2',
    viewCountText: '2K', publishedTimeText: '3h ago',
  },
  {
    id: 'wl3', title: 'WL Video 3', thumbnailUrl: 'https://wl3.jpg',
    thumbnailWidth: 360, thumbnailHeight: 202,
    durationText: '30:00', authorName: 'WL Channel 3', authorUrl: '/c/wl3',
    authorId: 'UC_WL3',
    viewCountText: '3K', publishedTimeText: '4h ago',
  },
];

describe('injectFirstRow', () => {
  it('injects N cards at the beginning of the feed', () => {
    const feed = [makeVideoItem('a'), makeVideoItem('b'), makeVideoItem('c')];
    injectFirstRow(feed, wlVideos, 2, { playlistId: 'WL' });

    expect(feed).toHaveLength(5);

    const first = (feed[0] as any).richItemRenderer.content.lockupViewModel;
    expect(first.contentId).toBe('wl1');
    expect(first.metadata.lockupMetadataViewModel.title.content).toBe('WL Video 1');

    const second = (feed[1] as any).richItemRenderer.content.lockupViewModel;
    expect(second.contentId).toBe('wl2');
  });

  it('limits injection to available videos', () => {
    const feed = [makeVideoItem('a')];
    injectFirstRow(feed, wlVideos.slice(0, 1), 4, { playlistId: 'WL' });

    expect(feed).toHaveLength(2);
  });

  it('does nothing when videos array is empty', () => {
    const feed = [makeVideoItem('a')];
    injectFirstRow(feed, [], 4, { playlistId: 'WL' });
    expect(feed).toHaveLength(1);
  });

  it('does nothing when feed is empty', () => {
    const feed: any[] = [];
    injectFirstRow(feed, wlVideos, 4, { playlistId: 'WL' });
    expect(feed).toHaveLength(0);
  });

  it('does not mutate original WL videos array', () => {
    const feed = [makeVideoItem('a')];
    const videosCopy = [...wlVideos];
    injectFirstRow(feed, wlVideos, 2, { playlistId: 'WL' });
    expect(wlVideos).toEqual(videosCopy);
  });
});

describe('injectHorizontalFirstRow', () => {
  it('puts every cached video in one native section and preserves the vertical feed', () => {
    const nativeItems = [makeVideoItem('a'), makeVideoItem('b')];
    const continuation = { continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN' } };
    const feed: YtFeedItem[] = [...nativeItems, continuation];
    const originalVideos = structuredClone(wlVideos);

    expect(injectHorizontalFirstRow(feed, wlVideos, { playlistId: 'WL' })).toBe(3);

    expect(feed).toHaveLength(4);
    expect(feed.slice(1)).toEqual([...nativeItems, continuation]);
    expect(feed[1]).toBe(nativeItems[0]);
    expect(feed.at(-1)).toBe(continuation);
    expect(feed[0]).toMatchObject({
      richSectionRenderer: {
        content: {
          shelfRenderer: {
            hideHeader: true,
            content: {
              horizontalListRenderer: {
                force16By9ThumbnailAspectRatio: true,
                previousButton: { buttonRenderer: { icon: { iconType: 'CHEVRON_LEFT' } } },
                nextButton: { buttonRenderer: { icon: { iconType: 'CHEVRON_RIGHT' } } },
                items: wlVideos.map((video) => ({
                  lockupViewModel: {
                    contentId: video.id,
                    metadata: { lockupMetadataViewModel: { title: { content: video.title } } },
                    rendererContext: {
                      commandContext: { onTap: { innertubeCommand: { watchEndpoint: { videoId: video.id } } } },
                    },
                  },
                })),
              },
            },
          },
        },
      },
    });
    expect(wlVideos).toEqual(originalVideos);
  });

  it('leaves the feed unchanged without videos or native feed contents', () => {
    const nativeItem = makeVideoItem('a');
    const feed: YtFeedItem[] = [nativeItem];
    expect(injectHorizontalFirstRow(feed, [], { playlistId: 'WL' })).toBe(0);
    expect(feed).toEqual([nativeItem]);

    const emptyFeed: YtFeedItem[] = [];
    expect(injectHorizontalFirstRow(emptyFeed, wlVideos, { playlistId: 'WL' })).toBe(0);
    expect(emptyFeed).toEqual([]);
  });
});

describe('injectMixed', () => {
  beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99); // Ensures startIndex = interval for backward compatibility with these tests
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('injects cards mixed throughout the feed at specified intervals', () => {
    const feed = [
      makeVideoItem('a'),
      makeVideoItem('b'),
      makeVideoItem('c'),
      makeVideoItem('d'),
      makeVideoItem('e'),
    ];
    injectMixed(feed, wlVideos, { interval: 2, playlistId: 'WL' });

    // Initial items: a, b, c, d, e
    // Mixed at interval 2:
    // Index 2: insert wl1 -> a, b, wl1, c, d, e
    // Index 5: insert wl2 -> a, b, wl1, c, d, wl2, e
    expect(feed).toHaveLength(7);
    expect((feed[2] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl1');
    expect((feed[5] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl2');
  });

  it('stops when running out of videos', () => {
    const feed = [
      makeVideoItem('a'),
      makeVideoItem('b'),
      makeVideoItem('c'),
      makeVideoItem('d'),
      makeVideoItem('e'),
    ];
    injectMixed(feed, wlVideos.slice(0, 1), { interval: 2, playlistId: 'WL' });

    expect(feed).toHaveLength(6);
    expect((feed[2] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl1');
  });

  it('does nothing when videos array is empty', () => {
    const feed = [makeVideoItem('a')];
    injectMixed(feed, [], { interval: 2, playlistId: 'WL' });
    expect(feed).toHaveLength(1);
  });

  it('does nothing when feed is empty', () => {
    const feed: any[] = [];
    injectMixed(feed, wlVideos, { interval: 4, playlistId: 'WL' });
    expect(feed).toHaveLength(0);
  });
});

describe('injectFirstRowAndMixed', () => {
  it('injects first row and then mixes the rest', () => {
    const feed = [
      makeVideoItem('a'),
      makeVideoItem('b'),
      makeVideoItem('c'),
      makeVideoItem('d'),
      makeVideoItem('e'),
    ];
    
    injectFirstRowAndMixed(feed, wlVideos, 2, { interval: 2, isContinuation: false, playlistId: 'WL' });

    expect(feed).toHaveLength(8);
    
    expect((feed[0] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl1');
    expect((feed[1] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl2');
    
    expect((feed[2] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('a');
    expect((feed[3] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('b');
    
    expect((feed[4] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl3');
  });

  it('injects mixed only on continuation', () => {
    const feed = [
      makeVideoItem('a'),
      makeVideoItem('b'),
      makeVideoItem('c'),
    ];
    
    injectFirstRowAndMixed(feed, wlVideos, 2, { interval: 1, isContinuation: true, playlistId: 'WL' });
    
    expect(feed).toHaveLength(5);
    
    expect((feed[0] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('a');
    expect((feed[1] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl1');
  });
});

describe('injectFullFeed', () => {
  const targetId = 'rich-grid-target';
  const serverContinuationToken = { continuationItemRenderer: { trigger: 'CONTINUATION_TRIGGER_ON_ITEM_SHOWN' } };

  it('replaces the entire feed with a page of WL videos and a synthetic continuation', () => {
    const feed = [makeVideoItem('a'), makeVideoItem('b'), makeVideoItem('c'), serverContinuationToken as any];
    const nextOffset = injectFullFeed(feed, wlVideos, 2, 0, { targetId, continuationMode: 'finite', playlistId: 'WL' });

    expect(nextOffset).toBe(2);
    expect(feed).toHaveLength(3);
    expect((feed[0] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl1');
    expect((feed[1] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl2');
    expect(feed[2]).not.toBe(serverContinuationToken);
    expect((feed[2] as any).continuationItemRenderer.continuationEndpoint.appendContinuationItemsAction).toMatchObject({
      targetId,
      continuationItems: [],
      ytwlSyntheticFullFeed: true,
      syntheticContinuationId: FULL_FEED_SYNTHETIC_CONTINUATION,
    });
  });

  it('advances offset correctly across multiple pages', () => {
    const feed1 = [makeVideoItem('a'), serverContinuationToken as any];
    const offset1 = injectFullFeed(feed1, wlVideos, 2, 0, { targetId, continuationMode: 'finite', playlistId: 'WL' });
    expect(offset1).toBe(2);

    const feed2 = [makeVideoItem('b'), serverContinuationToken as any];
    const offset2 = injectFullFeed(feed2, wlVideos, 2, offset1, { targetId, continuationMode: 'finite', playlistId: 'WL' });
    expect(offset2).toBe(3);
    expect((feed2[0] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl3');
    expect(feed2).toHaveLength(1);
  });

  it('does not include continuation when last page is reached', () => {
    const feed = [makeVideoItem('x'), serverContinuationToken as any];
    // offset=2, pageSize=2 -> only 1 video left (wl3)
    injectFullFeed(feed, wlVideos, 2, 2, { targetId, continuationMode: 'finite', playlistId: 'WL' });

    expect(feed.every(item => !('continuationItemRenderer' in item))).toBe(true);
  });

  it('does nothing when videos array is empty', () => {
    const feed = [makeVideoItem('a'), makeVideoItem('b')];
    const nextOffset = injectFullFeed(feed, [], 2, 0, { targetId, continuationMode: 'finite', playlistId: 'WL' });
    expect(nextOffset).toBe(0);
    expect(feed).toHaveLength(2);
  });

  it('keeps a synthetic continuation at the end of a shuffle loop page', () => {
    const feed = [makeVideoItem('x'), serverContinuationToken as any];
    const nextOffset = injectFullFeed(feed, wlVideos, 2, 2, { targetId, continuationMode: 'loop', playlistId: 'WL' });

    expect(nextOffset).toBe(3);
    expect(feed).toHaveLength(2);
    expect((feed[0] as any).richItemRenderer.content.lockupViewModel.contentId).toBe('wl3');
    expect((feed[1] as any).continuationItemRenderer.continuationEndpoint.appendContinuationItemsAction.ytwlSyntheticFullFeed).toBe(true);
  });

  it('does not mutate the videos array', () => {
    const feed = [makeVideoItem('a'), serverContinuationToken as any];
    const videosCopy = [...wlVideos];
    injectFullFeed(feed, wlVideos, 2, 0, { targetId, continuationMode: 'finite', playlistId: 'WL' });
    expect(wlVideos).toEqual(videosCopy);
  });
});

describe('createSyntheticFullFeedContinuation', () => {
  it('creates an action endpoint that YouTube can route through append continuation handling', () => {
    const item = createSyntheticFullFeedContinuation('grid-target');
    const action = (item as any).continuationItemRenderer.continuationEndpoint.appendContinuationItemsAction;

    expect((item as any).continuationItemRenderer.trigger).toBe('CONTINUATION_TRIGGER_ON_ITEM_SHOWN');
    expect(action).toMatchObject({
      targetId: 'grid-target',
      continuationItems: [],
      ytwlSyntheticFullFeed: true,
      syntheticContinuationId: FULL_FEED_SYNTHETIC_CONTINUATION,
    });
  });
});

describe('extractMenuLabels', () => {
  it('returns undefined when feed items contain no menuButton', () => {
    const feed = [makeVideoItem('a'), makeVideoItem('b')];
    expect(extractMenuLabels(feed as YtFeedItem[])).toBeUndefined();
  });

  it('correctly extracts localized labels from native menuButton items', () => {
    const nativeItemWithMenu: YtFeedItem = {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'native_1',
            metadata: {
              lockupMetadataViewModel: {
                title: { content: 'Native Title' },
                menuButton: {
                  buttonViewModel: {
                    accessibilityText: 'Дії над відео',
                    onTap: {
                      innertubeCommand: {
                        showSheetCommand: {
                          panelLoadingStrategy: {
                            inlineContent: {
                              sheetViewModel: {
                                content: {
                                  listViewModel: {
                                    listItems: [
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Додати в чергу' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'ADD_TO_QUEUE_TAIL' } }] },
                                        },
                                      },
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Зберегти у список' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'BOOKMARK_BORDER' } }] },
                                        },
                                      },
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Поділитись' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'SHARE' } }] },
                                        },
                                      },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const labels = extractMenuLabels([nativeItemWithMenu]);
    expect(labels).toBeDefined();
    expect(labels?.moreActions).toBe('Дії над відео');
    expect(labels?.addToQueue).toBe('Додати в чергу');
    expect(labels?.saveToPlaylist).toBe('Зберегти у список');
    expect(labels?.share).toBe('Поділитись');
  });

  it('aggregates labels across multiple items when individual items have partial menus', () => {
    const item1: YtFeedItem = {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'native_partial_1',
            metadata: {
              lockupMetadataViewModel: {
                menuButton: {
                  buttonViewModel: {
                    accessibilityText: 'More options',
                    onTap: {
                      innertubeCommand: {
                        showSheetCommand: {
                          panelLoadingStrategy: {
                            inlineContent: {
                              sheetViewModel: {
                                content: {
                                  listViewModel: {
                                    listItems: [
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Share video' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'SHARE' } }] },
                                        },
                                      },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const item2: YtFeedItem = {
      richItemRenderer: {
        content: {
          lockupViewModel: {
            contentId: 'native_partial_2',
            metadata: {
              lockupMetadataViewModel: {
                menuButton: {
                  buttonViewModel: {
                    onTap: {
                      innertubeCommand: {
                        showSheetCommand: {
                          panelLoadingStrategy: {
                            inlineContent: {
                              sheetViewModel: {
                                content: {
                                  listViewModel: {
                                    listItems: [
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Queue it' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'ADD_TO_QUEUE_TAIL' } }] },
                                        },
                                      },
                                      {
                                        listItemViewModel: {
                                          title: { content: 'Save to list' },
                                          leadingImage: { sources: [{ clientResource: { imageName: 'BOOKMARK_BORDER' } }] },
                                        },
                                      },
                                    ],
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    };

    const labels = extractMenuLabels([item1, item2]);
    expect(labels).toEqual({
      moreActions: 'More options',
      share: 'Share video',
      addToQueue: 'Queue it',
      saveToPlaylist: 'Save to list',
    });
  });

  it('safely skips malformed, null, or ad items without throwing', () => {
    const malformed = [
      null as unknown as YtFeedItem,
      { adSlotRenderer: {} } as unknown as YtFeedItem,
      { richItemRenderer: { content: {} } } as unknown as YtFeedItem,
    ];
    expect(extractMenuLabels(malformed)).toBeUndefined();
  });
});
