// Objectflix: this is the api_episodes_id part, kept here so the rest of the app knows exactly where to look.
import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { Episode } from "./schemas";
import { displayEpisodeTitle } from "./episode_titles";
import { getMediaUrl } from "./b2";

const UNLOCK_HEADER = "x-objectflix-unlock";
import { validArgUnlock } from "./arg_unlock.js";

export class GetEpisode extends OpenAPIRoute {
  schema = {
    tags: ["Episodes"],
    summary: "Get an episode by ID",
    request: {
      params: z.object({
        id: z.uuid(),
      }),
    },
    responses: {
      "200": {
        description: "Successful response with a single episode",
        content: {
          "application/json": {
            schema: z.object({
              success: z.boolean(),
              episode: Episode,
            }),
            example: {
              success: true,
              episode: {
                id: "123e4567-e89b-12d3-a456-426614174002",
                seasonId: "123e4567-e89b-12d3-a456-426614174001",
                showId: "123e4567-e89b-12d3-a456-426614174000",
                title: "Pilot Episode",
                description: "The first episode description",
                image: "https://example.com/pilot.jpg",
              },
            },
          },
        },
      },
      "404": {
        description: "Episode not found",
        content: {
          "application/json": {
            schema: z.object({
              success: z.boolean(),
              error: z.string(),
            }),
            example: {
              success: false,
              error: "Episode not found",
            },
          },
        },
      },
    },
  };

  // Loads episode metadata and its media URL; hidden episodes require the unlock header.
  async handle(c) {
    
    const data = await this.getValidatedData();
    const { id } = data.params;

    const DB = c.env.DB;

    const episode = await DB.prepare(
      "SELECT id, season_id, show_id, episode_number, title, description, image, video_key, hidden FROM episodes WHERE id = ?"
    ).bind(id).first();

    if (!episode) {
      return c.json({ success: false, error: "Episode not found" }, 404);
    }

    
    if (episode.hidden === 1 && !(await validArgUnlock(c.env, c.req.header(UNLOCK_HEADER)))) {
      return c.json({ success: false, error: "Episode not found" }, 404);
    }

    return {
      success: true,
      episode: {
        id: episode.id,
        seasonId: episode.season_id,
        showId: episode.show_id,
        episodeNumber: episode.episode_number,
        title: displayEpisodeTitle(episode.title),
        description: episode.description ?? undefined,
        image: episode.image ?? undefined,
        videoUrl: getMediaUrl(new URL(c.req.url).origin, episode.video_key),
      },
    };
  }
}
