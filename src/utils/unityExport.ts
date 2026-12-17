import JSZip from 'jszip';
import {
  AnnotationRegion,
  ExtractedProp,
  InpaintPatch,
  InteractivePoint,
  LAYER_CONFIGS,
  LayerId,
  MapTile,
  Point,
  TileBlendConfig,
} from '../types/map';
import {
  getMapPixelBounds,
  getTileRect,
  renderStitchedMapDataUrl,
  TileMetrics,
} from './tileGeometry';

export interface ExportPoint {
  x: number;
  y: number;
}

export interface ExportTileEntry {
  uuid: string;
  key: string;
  col: number;
  row: number;
  isCenterTile: boolean;
  filename: string;
  engine: string;
  pixelRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  normalizedRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface ExportPropEntry {
  uuid: string;
  name: string;
  sourceRegionId: string;
  filename: string;
  tileKey: string | null;
  pixelRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  pivotY: number; // Pixels from map top
  normalizedPivotY: number; // Unity Sprite Pivot Y (0 = bottom, 1 = top)
}

export interface ExportRegionEntry {
  id: string;
  uuid: string;
  name: string;
  tag: string;
  customId: string;
  shapeType: 'rect' | 'polygon' | 'freehand';
  tileKey: string | null;
  pivotY: number | null;
  pixelPoints: ExportPoint[];
  normalizedMapPoints: ExportPoint[];
  normalizedTilePoints: ExportPoint[] | null;
}

export interface ExportWaypointEntry {
  id: string;
  uuid: string;
  name: string;
  tag: string;
  customId: string;
  tileKey: string | null;
  pixelPos: ExportPoint;
  normalizedMapPos: ExportPoint;
}

export interface ExportLayerBlock {
  id: LayerId;
  label: string;
  unitySortingLayer: string;
  unityColliderType: string;
  count: number;
  regions: ExportRegionEntry[];
}

export interface MapLayoutJson {
  schemaVersion: string;
  exportedAt: string;
  projection: 'isometric_2_to_1';
  subdivisionMode: 4 | 8 | 12;
  tileSize: {
    centerWidth: number;
    centerHeight: number;
    width: number;
    height: number;
  };
  grid: {
    minCol: number;
    maxCol: number;
    minRow: number;
    maxRow: number;
    cols: number;
    rows: number;
  };
  mapSize: {
    originX: number;
    originY: number;
    width: number;
    height: number;
  };
  overlap: {
    horizontalPercent: number;
    verticalPercent: number;
    horizontalPx: number;
    verticalPx: number;
    stepX: number;
    stepY: number;
  };
  tiles: ExportTileEntry[];
  props: ExportPropEntry[];
  points: ExportWaypointEntry[];
  layers: {
    occlusion: ExportLayerBlock;
    collision: ExportLayerBlock;
    adjustment: ExportLayerBlock;
    topmost: ExportLayerBlock;
    triggers: ExportLayerBlock;
  };
}

function roundNum(n: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

export function tileExportFilename(col: number, row: number): string {
  return `tiles/tile_${col}_${row}.png`;
}

export function propExportFilename(uuid: string): string {
  return `props/prop_${uuid.slice(0, 8)}.png`;
}

export function buildMapLayoutJson(
  tiles: Record<string, MapTile>,
  regions: AnnotationRegion[],
  points: InteractivePoint[],
  props: ExtractedProp[],
  metrics: TileMetrics,
  overlapXPercent: number,
  overlapYPercent: number
): MapLayoutJson {
  const generatedTiles = Object.values(tiles)
    .filter((t) => t.status === 'generated' && t.imageDataUrl)
    .sort((a, b) => a.row - b.row || a.col - b.col);

  const bounds = getMapPixelBounds(tiles, metrics);

  const tileEntries: ExportTileEntry[] = generatedTiles.map((tile) => {
    const r = getTileRect(tile.col, tile.row, metrics);
    const localX = Math.round(r.x - bounds.originX);
    const localY = Math.round(r.y - bounds.originY);
    return {
      uuid: tile.uuid,
      key: tile.key,
      col: tile.col,
      row: tile.row,
      isCenterTile: tile.col === 0 && tile.row === 0,
      filename: tileExportFilename(tile.col, tile.row),
      engine: tile.engine,
      pixelRect: {
        x: localX,
        y: localY,
        width: r.width,
        height: r.height,
      },
      normalizedRect: {
        x: roundNum(localX / Math.max(1, bounds.width)),
        y: roundNum(localY / Math.max(1, bounds.height)),
        width: roundNum(r.width / Math.max(1, bounds.width)),
        height: roundNum(r.height / Math.max(1, bounds.height)),
      },
    };
  });

  const propEntries: ExportPropEntry[] = props.map((prop) => {
    const localX = Math.round(prop.x - bounds.originX);
    const localY = Math.round(prop.y - bounds.originY);
    const localPivotY = roundNum(prop.pivotY - bounds.originY, 2);
    // Unity Sprite Pivot Y: 0 = bottom of sprite, 1 = top of sprite
    const distFromBottom = prop.y + prop.height - prop.pivotY;
    const normalizedPivotY = roundNum(
      Math.min(1, Math.max(0, distFromBottom / Math.max(1, prop.height))),
      4
    );
    return {
      uuid: prop.uuid,
      name: prop.name,
      sourceRegionId: prop.sourceRegionId,
      filename: propExportFilename(prop.uuid),
      tileKey: prop.tileKey,
      pixelRect: {
        x: localX,
        y: localY,
        width: prop.width,
        height: prop.height,
      },
      pivotY: localPivotY,
      normalizedPivotY,
    };
  });

  const pointEntries: ExportWaypointEntry[] = points.map((pt) => {
    const lx = roundNum(pt.x - bounds.originX, 2);
    const ly = roundNum(pt.y - bounds.originY, 2);
    return {
      id: pt.id,
      uuid: pt.uuid,
      name: pt.name,
      tag: pt.tag || 'Waypoint',
      customId: pt.customId || '',
      tileKey: pt.tileKey,
      pixelPos: { x: lx, y: ly },
      normalizedMapPos: {
        x: roundNum(lx / Math.max(1, bounds.width)),
        y: roundNum(ly / Math.max(1, bounds.height)),
      },
    };
  });

  const buildLayerBlock = (layerId: LayerId): ExportLayerBlock => {
    const meta = LAYER_CONFIGS.find((l) => l.id === layerId)!;
    const layerRegions = regions.filter((r) => r.layerId === layerId);

    const mappedRegions: ExportRegionEntry[] = layerRegions.map((reg) => {
      const pixelPoints: ExportPoint[] = reg.points.map((p: Point) => ({
        x: roundNum(p.x - bounds.originX, 2),
        y: roundNum(p.y - bounds.originY, 2),
      }));

      const normalizedMapPoints: ExportPoint[] = pixelPoints.map((p) => ({
        x: roundNum(p.x / Math.max(1, bounds.width)),
        y: roundNum(p.y / Math.max(1, bounds.height)),
      }));

      let normalizedTilePoints: ExportPoint[] | null = null;
      if (reg.tileKey && tiles[reg.tileKey]) {
        const ownerTile = tiles[reg.tileKey];
        const tr = getTileRect(ownerTile.col, ownerTile.row, metrics);
        normalizedTilePoints = reg.points.map((p) => ({
          x: roundNum((p.x - tr.x) / Math.max(1, tr.width)),
          y: roundNum((p.y - tr.y) / Math.max(1, tr.height)),
        }));
      }

      return {
        id: reg.id,
        uuid: reg.uuid,
        name: reg.name,
        tag: reg.tag || meta.englishKey,
        customId: reg.customId || '',
        shapeType: reg.shapeType,
        tileKey: reg.tileKey,
        pivotY: typeof reg.pivotY === 'number' ? roundNum(reg.pivotY - bounds.originY, 2) : null,
        pixelPoints,
        normalizedMapPoints,
        normalizedTilePoints,
      };
    });

    return {
      id: layerId,
      label: meta.name,
      unitySortingLayer: meta.unitySortingLayer,
      unityColliderType: meta.unityColliderType,
      count: mappedRegions.length,
      regions: mappedRegions,
    };
  };

  return {
    schemaVersion: '2.0.0',
    exportedAt: new Date().toISOString(),
    projection: 'isometric_2_to_1',
    subdivisionMode: metrics.subdivisionMode,
    tileSize: {
      centerWidth: metrics.centerWidth,
      centerHeight: metrics.centerHeight,
      width: metrics.tileWidth,
      height: metrics.tileHeight,
    },
    grid: {
      minCol: bounds.minCol,
      maxCol: bounds.maxCol,
      minRow: bounds.minRow,
      maxRow: bounds.maxRow,
      cols: bounds.cols,
      rows: bounds.rows,
    },
    mapSize: {
      originX: bounds.originX,
      originY: bounds.originY,
      width: bounds.width,
      height: bounds.height,
    },
    overlap: {
      horizontalPercent: overlapXPercent,
      verticalPercent: overlapYPercent,
      horizontalPx: metrics.overlapPxX,
      verticalPx: metrics.overlapPxY,
      stepX: metrics.stepX,
      stepY: metrics.stepY,
    },
    tiles: tileEntries,
    props: propEntries,
    points: pointEntries,
    layers: {
      occlusion: buildLayerBlock('occlusion'),
      collision: buildLayerBlock('collision'),
      adjustment: buildLayerBlock('adjustment'),
      topmost: buildLayerBlock('topmost'),
      triggers: buildLayerBlock('triggers'),
    },
  };
}

export const MAP_MARKER_DATA_CSHARP = `using UnityEngine;

/// <summary>
/// 挂载于分块、独立物件、触发区域与交互点位上的持久化标识组件。
/// 放置路径：Assets/Scripts/MapMarkerData.cs
/// 作用：在非破坏性增量导入时通过 UUID 匹配场景已有物体，完整保留您手动挂载的业务脚本与引用。
/// </summary>
public class MapMarkerData : MonoBehaviour
{
    [Header("工坊持久化标识 (请勿手动清空)")]
    public string uuid;
    public string layerType;

    [Header("《尘劫》业务标签与自定义 ID")]
    public string markerName;
    public string markerTag;
    public string customId;

    [Header("2.5D Y-Sort 基点 (像素)")]
    public float pivotY;
}
`;

export const UNITY_IMPORTER_CSHARP = `using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEditor.U2D;
using UnityEngine;
using UnityEngine.U2D;

/// <summary>
/// 《尘劫》2D 等距地图拼接数据包 Unity 非破坏性增量导入器
/// 放置路径：Assets/Editor/IsometricMapImporter.cs
/// 前置文件：Assets/Scripts/MapMarkerData.cs（随 ZIP 一并导出）
/// 菜单路径：Tools -> 尘劫 2D 等距地图 -> 增量导入 map_layout.json
/// </summary>
public class IsometricMapImporter : EditorWindow
{
    private TextAsset layoutJsonAsset;
    private float pixelsPerUnit = 64f;
    private string rootObjectName = "ChenJie_IsometricMap";
    private string obstacleLayerName = "Obstacle";
    private bool incrementalUpdate = true;
    private bool disableMipMaps = true;
    private bool buildSpriteAtlas = true;

    [MenuItem("Tools/尘劫 2D 等距地图/增量导入 map_layout.json")]
    public static void ShowWindow()
    {
        GetWindow<IsometricMapImporter>("尘劫 · 等距地图导入器");
    }

    private void OnGUI()
    {
        GUILayout.Label("2D 等距地图分块、独立物件与五层区域导入", EditorStyles.boldLabel);
        EditorGUILayout.Space(6);

        layoutJsonAsset = (TextAsset)EditorGUILayout.ObjectField(
            "map_layout.json",
            layoutJsonAsset,
            typeof(TextAsset),
            false
        );

        EditorGUILayout.BeginHorizontal();
        pixelsPerUnit = EditorGUILayout.FloatField("Pixels Per Unit (PPU)", pixelsPerUnit);
        if (GUILayout.Button("32", GUILayout.Width(32))) pixelsPerUnit = 32f;
        if (GUILayout.Button("64", GUILayout.Width(32))) pixelsPerUnit = 64f;
        if (GUILayout.Button("100", GUILayout.Width(38))) pixelsPerUnit = 100f;
        EditorGUILayout.EndHorizontal();

        rootObjectName = EditorGUILayout.TextField("场景根节点名称", rootObjectName);
        obstacleLayerName = EditorGUILayout.TextField("碰撞寻路层名 (Layer)", obstacleLayerName);
        incrementalUpdate = EditorGUILayout.Toggle("增量更新（按 UUID 保留已挂脚本）", incrementalUpdate);
        disableMipMaps = EditorGUILayout.Toggle("关闭 Generate Mip Maps（防模糊）", disableMipMaps);
        buildSpriteAtlas = EditorGUILayout.Toggle("自动创建/更新 SpriteAtlas 图集", buildSpriteAtlas);

        EditorGUILayout.Space(10);
        GUI.enabled = layoutJsonAsset != null;
        if (GUILayout.Button("一键导入 / 增量更新场景", GUILayout.Height(36)))
        {
            ImportMap();
        }
        GUI.enabled = true;
    }

    private void ImportMap()
    {
        string jsonAssetPath = AssetDatabase.GetAssetPath(layoutJsonAsset);
        string baseDir = Path.GetDirectoryName(jsonAssetPath)?.Replace("\\\\", "/") ?? "Assets";

        MapLayoutData data = JsonUtility.FromJson<MapLayoutData>(layoutJsonAsset.text);
        if (data == null || data.tiles == null || data.tiles.Length == 0)
        {
            EditorUtility.DisplayDialog("导入失败", "未能在 map_layout.json 中解析到有效分块数据。", "确定");
            return;
        }

        // 查找或创建场景根节点，并建立现有 UUID 索引（非破坏性增量更新）
        GameObject root = incrementalUpdate ? GameObject.Find(rootObjectName) : null;
        if (root == null)
        {
            root = new GameObject(rootObjectName);
            Undo.RegisterCreatedObjectUndo(root, "Create Isometric Map Root");
        }

        Dictionary<string, GameObject> existingByUuid = new Dictionary<string, GameObject>();
        if (incrementalUpdate)
        {
            foreach (MapMarkerData marker in root.GetComponentsInChildren<MapMarkerData>(true))
            {
                if (!string.IsNullOrEmpty(marker.uuid) && !existingByUuid.ContainsKey(marker.uuid))
                {
                    existingByUuid[marker.uuid] = marker.gameObject;
                }
            }
        }

        float mapHeightPx = data.mapSize.height;
        int obstacleLayerIdx = LayerMask.NameToLayer(obstacleLayerName);
        List<UnityEngine.Object> atlasSprites = new List<UnityEngine.Object>();

        // 1. 摆设 / 更新分块 Sprite
        Transform tilesParent = FindOrCreateGroup(root.transform, "Tiles");
        foreach (TileEntry tile in data.tiles)
        {
            string spritePath = baseDir + "/" + tile.filename;
            Sprite sprite = ConfigureAndLoadSprite(spritePath, new Vector2(0.5f, 0.5f));
            if (sprite != null) atlasSprites.Add(sprite);

            GameObject tileGo = GetOrCreateTrackedObject(
                existingByUuid,
                tile.uuid,
                $"Tile_{tile.col}_{tile.row}",
                tilesParent,
                "tile",
                tile.key,
                "",
                0f
            );

            float centerX = (tile.pixelRect.x + tile.pixelRect.width * 0.5f) / pixelsPerUnit;
            float centerY = (mapHeightPx - (tile.pixelRect.y + tile.pixelRect.height * 0.5f)) / pixelsPerUnit;
            tileGo.transform.position = new Vector3(centerX, centerY, 0f);

            SpriteRenderer sr = tileGo.GetComponent<SpriteRenderer>() ?? tileGo.AddComponent<SpriteRenderer>();
            sr.sprite = sprite;
            sr.sortingOrder = (tile.row * 1000) + tile.col;
        }

        // 2. 摆设 / 更新已剥离的独立透明物件（支持 Y-Sort Bottom Pivot）
        if (data.props != null && data.props.Length > 0)
        {
            Transform propsParent = FindOrCreateGroup(root.transform, "Props_YSort");
            foreach (PropEntry prop in data.props)
            {
                string spritePath = baseDir + "/" + prop.filename;
                Vector2 spritePivot = new Vector2(0.5f, Mathf.Clamp01(prop.normalizedPivotY));
                Sprite sprite = ConfigureAndLoadSprite(spritePath, spritePivot);
                if (sprite != null) atlasSprites.Add(sprite);

                GameObject propGo = GetOrCreateTrackedObject(
                    existingByUuid,
                    prop.uuid,
                    prop.name,
                    propsParent,
                    "prop",
                    "Prop",
                    prop.sourceRegionId,
                    prop.pivotY
                );

                float worldX = (prop.pixelRect.x + prop.pixelRect.width * 0.5f) / pixelsPerUnit;
                float worldY = (mapHeightPx - prop.pivotY) / pixelsPerUnit;
                propGo.transform.position = new Vector3(worldX, worldY, 0f);

                SpriteRenderer sr = propGo.GetComponent<SpriteRenderer>() ?? propGo.AddComponent<SpriteRenderer>();
                sr.sprite = sprite;
                sr.spriteSortPoint = SpriteSortPoint.Pivot;
                sr.sortingOrder = 100;
            }
        }

        // 3. 摆设 / 更新五大图层区域（质心定位 + 局部 PolygonCollider2D + Obstacle 寻路层）
        if (data.layers != null)
        {
            BuildLayerGroup(root.transform, existingByUuid, data.layers.occlusion, mapHeightPx, false, true, -1);
            BuildLayerGroup(root.transform, existingByUuid, data.layers.collision, mapHeightPx, true, false, obstacleLayerIdx);
            BuildLayerGroup(root.transform, existingByUuid, data.layers.adjustment, mapHeightPx, false, true, -1);
            BuildLayerGroup(root.transform, existingByUuid, data.layers.topmost, mapHeightPx, false, true, -1);
            BuildLayerGroup(root.transform, existingByUuid, data.layers.triggers, mapHeightPx, false, true, -1);
        }

        // 4. 摆设 / 更新交互点位（山门传送点、NPC 站位、灵田采集点）
        if (data.points != null && data.points.Length > 0)
        {
            Transform pointsParent = FindOrCreateGroup(root.transform, "InteractivePoints");
            foreach (WaypointEntry pt in data.points)
            {
                GameObject ptGo = GetOrCreateTrackedObject(
                    existingByUuid,
                    pt.uuid,
                    string.IsNullOrEmpty(pt.customId) ? pt.name : $"{pt.name}_{pt.customId}",
                    pointsParent,
                    "point",
                    pt.tag,
                    pt.customId,
                    pt.pixelPos.y
                );

                float wx = pt.pixelPos.x / pixelsPerUnit;
                float wy = (mapHeightPx - pt.pixelPos.y) / pixelsPerUnit;
                ptGo.transform.position = new Vector3(wx, wy, 0f);
            }
        }

        // 5. 自动生成 / 更新 SpriteAtlas 合并 Draw Call
        if (buildSpriteAtlas && atlasSprites.Count > 0)
        {
            CreateOrUpdateAtlas(baseDir + "/" + rootObjectName + ".spriteatlas", atlasSprites.ToArray());
        }

        Selection.activeGameObject = root;
        Debug.Log($"[IsometricMapImporter] 增量导入完成：{data.tiles.Length} 分块，{(data.props?.Length ?? 0)} 独立物件，{(data.points?.Length ?? 0)} 交互点位。");
    }

    private Sprite ConfigureAndLoadSprite(string spritePath, Vector2 pivot)
    {
        TextureImporter importer = AssetImporter.GetAtPath(spritePath) as TextureImporter;
        if (importer != null)
        {
            bool changed = false;
            if (importer.textureType != TextureImporterType.Sprite) { importer.textureType = TextureImporterType.Sprite; changed = true; }
            if (Mathf.Abs(importer.spritePixelsPerUnit - pixelsPerUnit) > 0.01f) { importer.spritePixelsPerUnit = pixelsPerUnit; changed = true; }
            if (importer.spriteImportMode != SpriteImportMode.Single) { importer.spriteImportMode = SpriteImportMode.Single; changed = true; }
            if (disableMipMaps && importer.mipmapEnabled) { importer.mipmapEnabled = false; changed = true; }
            if (Vector2.Distance(importer.spritePivot, pivot) > 0.001f)
            {
                TextureImporterSettings settings = new TextureImporterSettings();
                importer.ReadTextureSettings(settings);
                settings.spriteAlignment = (int)SpriteAlignment.Custom;
                settings.spritePivot = pivot;
                importer.SetTextureSettings(settings);
                changed = true;
            }
            if (changed) importer.SaveAndReimport();
        }
        return AssetDatabase.LoadAssetAtPath<Sprite>(spritePath);
    }

    private Transform FindOrCreateGroup(Transform parent, string groupName)
    {
        Transform existing = parent.Find(groupName);
        if (existing != null) return existing;
        GameObject go = new GameObject(groupName);
        go.transform.SetParent(parent, false);
        return go.transform;
    }

    private GameObject GetOrCreateTrackedObject(
        Dictionary<string, GameObject> existingByUuid,
        string uuid,
        string objectName,
        Transform parent,
        string layerType,
        string tagStr,
        string customId,
        float pivotY
    )
    {
        GameObject go;
        if (!string.IsNullOrEmpty(uuid) && existingByUuid.TryGetValue(uuid, out go) && go != null)
        {
            go.name = objectName;
            if (go.transform.parent != parent) go.transform.SetParent(parent, true);
        }
        else
        {
            go = new GameObject(objectName);
            go.transform.SetParent(parent, false);
        }

        MapMarkerData marker = go.GetComponent<MapMarkerData>() ?? go.AddComponent<MapMarkerData>();
        marker.uuid = uuid;
        marker.layerType = layerType;
        marker.markerName = objectName;
        marker.markerTag = tagStr;
        marker.customId = customId;
        marker.pivotY = pivotY;
        return go;
    }

    private void BuildLayerGroup(
        Transform parent,
        Dictionary<string, GameObject> existingByUuid,
        LayerBlock layer,
        float mapHeightPx,
        bool isSolidCollider,
        bool isTrigger,
        int unityLayerIdx
    )
    {
        if (layer == null) return;
        Transform layerParent = FindOrCreateGroup(parent, $"{layer.unitySortingLayer}_{layer.label}");
        if (layer.regions == null) return;

        foreach (RegionEntry reg in layer.regions)
        {
            if (reg.pixelPoints == null || reg.pixelPoints.Length < 3) continue;

            // 计算几何质心，将物体 Pivot 置于区域中心并使用局部碰撞体顶点
            Vector2 centroid = Vector2.zero;
            Vector2[] worldPoints = new Vector2[reg.pixelPoints.Length];
            for (int i = 0; i < reg.pixelPoints.Length; i++)
            {
                float wx = reg.pixelPoints[i].x / pixelsPerUnit;
                float wy = (mapHeightPx - reg.pixelPoints[i].y) / pixelsPerUnit;
                worldPoints[i] = new Vector2(wx, wy);
                centroid += worldPoints[i];
            }
            centroid /= worldPoints.Length;

            GameObject regGo = GetOrCreateTrackedObject(
                existingByUuid,
                reg.uuid,
                string.IsNullOrEmpty(reg.customId) ? $"{reg.name}_{reg.shapeType}" : $"{reg.name}_{reg.customId}",
                layerParent,
                layer.id,
                reg.tag,
                reg.customId,
                reg.pivotY
            );

            regGo.transform.position = new Vector3(centroid.x, centroid.y, 0f);
            if (unityLayerIdx >= 0) regGo.layer = unityLayerIdx;

            Vector2[] localPoints = new Vector2[worldPoints.Length];
            for (int i = 0; i < worldPoints.Length; i++)
            {
                localPoints[i] = worldPoints[i] - centroid;
            }

            PolygonCollider2D poly = regGo.GetComponent<PolygonCollider2D>() ?? regGo.AddComponent<PolygonCollider2D>();
            poly.isTrigger = isTrigger && !isSolidCollider;
            poly.SetPath(0, localPoints);
        }
    }

    private void CreateOrUpdateAtlas(string atlasPath, UnityEngine.Object[] packables)
    {
        SpriteAtlas atlas = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(atlasPath);
        if (atlas == null)
        {
            atlas = new SpriteAtlas();
            SpriteAtlasPackingSettings packSettings = new SpriteAtlasPackingSettings
            {
                blockOffset = 1,
                enableRotation = false,
                enableTightPacking = false,
                padding = 4
            };
            atlas.SetPackingSettings(packSettings);
            SpriteAtlasTextureSettings texSettings = new SpriteAtlasTextureSettings
            {
                generateMipMaps = !disableMipMaps,
                sRGB = true,
                filterMode = FilterMode.Bilinear
            };
            atlas.SetTextureSettings(texSettings);
            AssetDatabase.CreateAsset(atlas, atlasPath);
        }

        UnityEngine.Object[] existing = atlas.GetPackables();
        if (existing != null && existing.Length > 0) atlas.Remove(existing);
        atlas.Add(packables);
        EditorUtility.SetDirty(atlas);
        AssetDatabase.SaveAssets();
    }

    [Serializable]
    private class MapLayoutData
    {
        public string schemaVersion;
        public string projection;
        public int subdivisionMode;
        public MapSizeData mapSize;
        public TileEntry[] tiles;
        public PropEntry[] props;
        public WaypointEntry[] points;
        public LayersContainer layers;
    }

    [Serializable]
    private class MapSizeData { public float originX; public float originY; public float width; public float height; }

    [Serializable]
    private class TileEntry
    {
        public string uuid;
        public string key;
        public int col;
        public int row;
        public string filename;
        public RectData pixelRect;
    }

    [Serializable]
    private class PropEntry
    {
        public string uuid;
        public string name;
        public string sourceRegionId;
        public string filename;
        public RectData pixelRect;
        public float pivotY;
        public float normalizedPivotY;
    }

    [Serializable]
    private class WaypointEntry
    {
        public string id;
        public string uuid;
        public string name;
        public string tag;
        public string customId;
        public PointData pixelPos;
    }

    [Serializable]
    private class RectData { public float x; public float y; public float width; public float height; }

    [Serializable]
    private class LayersContainer
    {
        public LayerBlock occlusion;
        public LayerBlock collision;
        public LayerBlock adjustment;
        public LayerBlock topmost;
        public LayerBlock triggers;
    }

    [Serializable]
    private class LayerBlock
    {
        public string id;
        public string label;
        public string unitySortingLayer;
        public RegionEntry[] regions;
    }

    [Serializable]
    private class RegionEntry
    {
        public string id;
        public string uuid;
        public string name;
        public string tag;
        public string customId;
        public string shapeType;
        public float pivotY;
        public PointData[] pixelPoints;
    }

    [Serializable]
    private class PointData { public float x; public float y; }
}
`;

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function dataUrlToBase64Content(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export function downloadLayoutJsonOnly(layout: MapLayoutJson) {
  const jsonStr = JSON.stringify(layout, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  triggerBlobDownload(blob, 'map_layout.json');
}

export function downloadProjectSnapshot(jsonContent: string) {
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  triggerBlobDownload(blob, `chenjie_map_project_${stamp}.project.json`);
}

export async function exportUnityZipPackage(
  tiles: Record<string, MapTile>,
  regions: AnnotationRegion[],
  points: InteractivePoint[],
  props: ExtractedProp[],
  inpaintPatches: InpaintPatch[],
  metrics: TileMetrics,
  overlapXPercent: number,
  overlapYPercent: number,
  blendConfig?: TileBlendConfig
): Promise<MapLayoutJson> {
  const layout = buildMapLayoutJson(
    tiles,
    regions,
    points,
    props,
    metrics,
    overlapXPercent,
    overlapYPercent
  );
  const zip = new JSZip();

  zip.file('map_layout.json', JSON.stringify(layout, null, 2));
  zip.file('Editor/IsometricMapImporter.cs', UNITY_IMPORTER_CSHARP);
  zip.file('Scripts/MapMarkerData.cs', MAP_MARKER_DATA_CSHARP);

  // All tiles are guaranteed genuine PNG Data URLs
  for (const tileEntry of layout.tiles) {
    const tile = tiles[tileEntry.key];
    if (!tile?.imageDataUrl) continue;
    zip.file(tileEntry.filename, dataUrlToBase64Content(tile.imageDataUrl), { base64: true });
  }

  // Export transparent extracted props
  for (const propEntry of layout.props) {
    const prop = props.find((p) => p.uuid === propEntry.uuid);
    if (!prop?.imageDataUrl) continue;
    zip.file(propEntry.filename, dataUrlToBase64Content(prop.imageDataUrl), { base64: true });
  }

  // Export feathered stitched preview including seam inpaint patches
  const stitchedUrl = await renderStitchedMapDataUrl(tiles, metrics, inpaintPatches, blendConfig);
  if (stitchedUrl) {
    zip.file('preview_stitched.png', dataUrlToBase64Content(stitchedUrl), { base64: true });
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(zipBlob, 'isometric_map_unity_pack.zip');
  return layout;
}
