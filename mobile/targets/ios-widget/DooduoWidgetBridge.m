#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(DooduoWidgetBridge, NSObject)

RCT_EXTERN_METHOD(setWidgetSnapshot:(NSString *)snapshotJson
                  localImagePath:(NSString * _Nullable)localImagePath
                  targetFileName:(NSString * _Nullable)targetFileName
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(clearWidgetCache:(NSString *)reason
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(reloadWidgets:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(getInstalledWidgetCount:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject)

@end
