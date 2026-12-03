package auth

import (
	"sync"
	"time"

	"github.com/hashicorp/golang-lru/v2/expirable"
)

type InstallationInvalidator interface {
	InvalidateInstallation(installationID string)
}

type UserClusterListCache interface {
	Get(routerUserID string) ([]UserClusterModelList, bool)
	Set(installationID, routerUserID string, lists []UserClusterModelList)
	InvalidateInstallation(installationID string)
}

type NoOpUserClusterListCache struct{}

func (NoOpUserClusterListCache) Get(string) ([]UserClusterModelList, bool) { return nil, false }
func (NoOpUserClusterListCache) Set(string, string, []UserClusterModelList) {
}
func (NoOpUserClusterListCache) InvalidateInstallation(string) {}

type userClusterCacheEntry struct {
	installationID string
	lists          []UserClusterModelList
}

type LRUUserClusterListCache struct {
	mu      sync.Mutex
	entries *expirable.LRU[string, userClusterCacheEntry]
}

func NewLRUUserClusterListCache(size int, ttl time.Duration) *LRUUserClusterListCache {
	return &LRUUserClusterListCache{entries: expirable.NewLRU[string, userClusterCacheEntry](size, nil, ttl)}
}

func (c *LRUUserClusterListCache) Get(routerUserID string) ([]UserClusterModelList, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	entry, ok := c.entries.Get(routerUserID)
	return entry.lists, ok
}

func (c *LRUUserClusterListCache) Set(installationID, routerUserID string, lists []UserClusterModelList) {
	if routerUserID == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries.Add(routerUserID, userClusterCacheEntry{installationID: installationID, lists: lists})
}

func (c *LRUUserClusterListCache) InvalidateInstallation(installationID string) {
	if installationID == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, user := range c.entries.Keys() {
		if entry, ok := c.entries.Peek(user); ok && entry.installationID == installationID {
			c.entries.Remove(user)
		}
	}
}

var (
	_ InstallationInvalidator = (*LRUAPIKeyCache)(nil)
	_ InstallationInvalidator = (*LRUUserClusterListCache)(nil)
	_ UserClusterListCache    = (*LRUUserClusterListCache)(nil)
	_ UserClusterListCache    = NoOpUserClusterListCache{}
)
